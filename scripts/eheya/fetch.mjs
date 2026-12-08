// いい部屋ネットの賃貸を取得する。scripts/fetch-suumo.mjs の fetchAll から呼ばれる。
//
// - 取得するのは、fetch.config.json の stations に挙げた駅だけ（区の全域は読まない）。
//   駅名から駅コードを引き（路線の一覧のページ 1 枚で分かる）、駅ごとの検索結果を読む。
//   載せるのは、最寄り駅がその駅の部屋だけ（検索結果には、近くの別の駅のほうが近い部屋も混ざる）。
// - いい部屋ネットは、多くの不動産会社の募集が集まるサイトなので、ほとんどの部屋は SUUMO にも載っている。
//   ほかのサイトですでに集めた部屋（所在地・階・賃料・間取り・面積が同じ）は取り込まず、ここにしか無い部屋だけを足す。
//   同じ部屋を複数の会社が載せていることも多いので、それも 1 件にまとめる。
// - 残った部屋の詳細ページ（交通・設備・二人入居の可否・構造・向き）を読む。1 回に読む件数には上限があり、
//   あふれた分は次の回に読む。一度読んだ詳細は public/data/eheya-details.json に保存して使い回す。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchesConfig } from '../droom/fetch.mjs';
import { nearestIsOneOf, resolveStations } from '../housemate/fetch.mjs';
import { BlockedError, NotFoundError, createClient } from '../suumo/client.mjs';
import { parseEheyaDetail, parseEheyaList, parseEheyaStations } from './parse.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DETAILS_PATH = resolve(ROOT, 'public/data/eheya-details.json');
const ORIGIN = 'https://www.eheya.net';
/** 1 駅あたりのページ数の上限（暴走防止）。ふつうは最後のページまで読んで先に終わる */
const SAFETY_PAGES = 60;
/** 1 回の取得で読む詳細ページの数の上限（既定）。fetch.config.json の eheyaDetailsPerRun で変えられる */
const DETAILS_PER_RUN = 300;
/** 保存した詳細を使い回す日数。過ぎたら取り直す */
const DETAIL_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** サイトの検索で選べる賃料（円）と面積（㎡）。これ以外の値は受け付けられない */
const PRICES = [
  ...Array.from({ length: 35 }, (_, i) => 30000 + i * 5000),
  ...Array.from({ length: 10 }, (_, i) => 210000 + i * 10000),
  350000, 400000, 450000, 500000, 1000000,
];
const AREAS = [...Array.from({ length: 19 }, (_, i) => 10 + i * 5), 200, 300, 400, 500, 750, 1000];
/** 取得条件の間取り → サイトの間取りの区分（「1LDK」には 1SLDK も含まれる） */
const PLANS = ['1R', '1K', '1DK', '1LDK', '2K', '2DK', '2LDK', '3K', '3DK', '3LDK'];
const KIND_CODES = { mansion: '1', apartment: '3', house: '4' };
/** 取得条件の features のうち、サイトの検索で絞り込めるもの（こだわり条件 ID → 検索の項目名） */
const FEATURE_PARAMS = {
  bt: 'toilet_code',
  reheat: 'reboil_bath_code',
  washlet: 'washlet_code',
  sink: 'free_wash_room',
  dryer: 'bath_drier_code',
  ac: 'aircon_code',
  al: 'autolock_code',
  box: 'delivery_mailbox_code',
  ev: 'lift_code',
  bike: 'bike_park_code',
  wash: 'washing_machine_place_code',
  corner: 'corner_house_code',
  pet: 'pet_code',
  net: 'internet_free_code',
  heat: 'floor_heating_code',
  wic: 'walkin_wardrobe_code',
  camera: 'crime_prev_camera',
  balcony: 'balcony_code',
  ih: 'ih_cooking_heater_code',
};

const snapUp = (values, v) => (v == null ? null : values.find((x) => x >= v) ?? null);
const snapDown = (values, v) => (v == null ? null : [...values].reverse().find((x) => x <= v) ?? null);

/**
 * 駅の検索結果のパス。page は 1 始まり。
 * サイト側で指定できる条件は取得条件より粗いので、広めに指定して、取得後に正確に絞り込む。
 */
export function buildEheyaListPath(stationCode, config, page = 1) {
  const q = new URLSearchParams();
  if (page > 1) q.set('page', String(page));
  const rentMin = snapDown(PRICES, config.rentMin == null ? null : config.rentMin * 10000);
  const rentMax = snapUp(PRICES, config.rentMax == null ? null : config.rentMax * 10000);
  if (rentMin != null) q.set('price_from', String(rentMin));
  if (rentMax != null) q.set('price_to', String(rentMax));
  if (config.inclFee) q.set('price_and_cost', '1');
  const plans = new Set((config.layouts ?? []).map((l) => (l === 'ワンルーム' ? '1R' : PLANS.includes(l) ? l : '4K_more')));
  for (const plan of plans) q.append('house_plan', plan);
  const areaMin = snapDown(AREAS, config.areaMin);
  const areaMax = snapUp(AREAS, config.areaMax);
  if (areaMin != null) q.set('use_part_area_from', String(areaMin));
  if (areaMax != null) q.set('use_part_area_to', String(areaMax));
  // 建物の種類は 1 つしか指定できないので、1 種類だけに絞っているときだけ使う
  if (config.types?.length === 1 && KIND_CODES[config.types[0]]) q.set('kind_code', KIND_CODES[config.types[0]]);
  for (const f of config.features ?? []) if (FEATURE_PARAMS[f]) q.set(FEATURE_PARAMS[f], '1');
  const query = q.toString();
  return `/tokyo/station/${stationCode}/search/${query ? `?${query}` : ''}`;
}

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return fallback;
  }
}

/** 「東京都目黒区架空町2」→「目黒区」 */
const wardOf = (address) => (address.match(/^東京都(.+?[区市町村])/) ?? [])[1] ?? null;

/** 別のサイトに載っている同じ部屋を見分けるためのキー（scripts/fetch-suumo.mjs の crossKey と同じ） */
const crossKey = (p) => [p.address, p.floor, p.rent, p.layout, p.area].join('|');

/**
 * 検索結果の部屋から、取り込む部屋を選ぶ。
 * - 同じ部屋（crossKey が同じ）が複数の会社から載っていれば 1 件にする。前回までに取り込んだ掲載（known）を優先し、
 *   無ければ部屋番号の分かる掲載、それも無ければ先に見つけた掲載を残す（ID がなるべく変わらないように）。
 * - ほかのサイトですでに集めた部屋（isListed）は、前回までに取り込んだ掲載でなければ外す。
 * → { picked, duplicates: 同じ部屋の別の掲載の数, listed: ほかのサイトにあって外した数 }
 */
export function pickEheyaRooms(rooms, { known = new Set(), isListed = () => false } = {}) {
  const rank = (r) => (known.has(r.id) ? 2 : r.room ? 1 : 0);
  const byKey = new Map();
  let duplicates = 0;
  for (const room of rooms) {
    const key = crossKey(room);
    const best = byKey.get(key);
    if (best) duplicates++;
    if (!best || rank(room) > rank(best)) byKey.set(key, room);
  }
  const picked = [];
  let listed = 0;
  for (const room of byKey.values()) {
    if (!known.has(room.id) && isListed(room)) listed++;
    else picked.push(room);
  }
  return { picked, duplicates, listed };
}

/** 検索結果の部屋と詳細 → アプリが読む形の物件。取得条件（種類・必須の設備）に合わなければ null。 */
export function toEheyaProperty(room, detail, config, firstSeen) {
  if (config.types?.length && !config.types.includes(room.type)) return null;
  const floors = room.floors ?? detail.floors ?? 1;
  // サイトの検索で絞り込んだ設備（FEATURE_PARAMS）は、設備欄の書き方にかかわらず「ある」として扱う
  const features = new Set([...detail.features, ...(config.features ?? []).filter((f) => FEATURE_PARAMS[f])]);
  if (room.isNow) features.add('now');
  if (room.floor != null && room.floor >= 2) features.add('f2');
  if (room.floor != null && floors >= 2 && room.floor === floors) features.add('top');
  if (room.deposit === 0) features.add('nodep');
  if (room.keyMoney === 0) features.add('nokey');
  if ((config.features ?? []).some((f) => !features.has(f))) return null;
  return {
    id: room.id,
    source: 'eheya',
    url: room.url,
    name: room.name,
    room: room.room || detail.room || '',
    ward: room.ward,
    address: room.address,
    access: detail.access?.length ? detail.access : room.access,
    rent: room.rent,
    fee: room.fee,
    deposit: room.deposit,
    keyMoney: room.keyMoney,
    layout: room.layout,
    layoutLabel: room.layoutLabel,
    area: room.area,
    age: room.age ?? 0,
    type: room.type,
    structure: detail.structure,
    floor: room.floor,
    floors,
    direction: detail.direction,
    twoOk: detail.twoOk,
    features: [...features],
    firstSeen,
    moveIn: detail.moveIn,
    plan: room.plan,
    image: room.image,
  };
}

/**
 * いい部屋ネットの物件を取得して、アプリが読む形の配列で返す。
 * stations は駅名の一覧（fetch.config.json の stations）、areas は取得するエリア（それ以外の市区町村の部屋は載せない）。
 * firstSeenOf(id, room) は、その物件を初めて見つけた日（前回のデータから引き継ぐ）を返す関数。
 * known は前回までに取り込んだ物件の ID、isListed(room) は「ほかのサイトですでに集めた部屋か」を返す関数。
 */
export async function fetchEheya({ config, stations: names = [], areas, firstSeenOf, known = new Set(), isListed = () => false, log, maxPages }) {
  if (!names.length) {
    log('いい部屋ネット: fetch.config.json の stations に駅が無いので、取得しません。');
    return [];
  }
  const client = createClient({ origin: ORIGIN, site: 'いい部屋ネット', delayMs: Math.max(2000, config.delayMs ?? 3000), log });
  const saved = await readJson(DETAILS_PATH, {});
  const details = saved.details ?? {};
  /** 検索結果で見つけたが、まだ詳細を読めていない部屋（ID → 初めて見つけた日）。読めた回に、その日付で載せる */
  const waiting = saved.waiting ?? {};

  const table = parseEheyaStations(await client.get('/tokyo/line/'));
  if (!table.length) throw new Error('駅の一覧を読み取れませんでした（ページの作りが変わった可能性があります）。');
  const { targets, unknown } = resolveStations(names, table);
  if (unknown.length) log(`いい部屋ネット: 駅の一覧に無い駅は取得しません: ${unknown.join('・')}`);
  if (!targets.length) return [];

  // 1. 駅ごとの検索結果から、条件に合う部屋を集める（同じ部屋が複数の駅に出てくるので、ID でまとめる）
  const wards = new Set(areas.map((a) => a.name));
  const rooms = new Map();
  let pages = 0;
  let outside = 0;
  for (const station of targets) {
    for (let page = 1; page <= (maxPages ?? SAFETY_PAGES); page++) {
      const result = parseEheyaList(await client.get(buildEheyaListPath(station.code, config, page)));
      pages++;
      for (const room of result.rooms) {
        if (rooms.has(room.id) || !matchesConfig(room, config)) continue;
        const ward = wardOf(room.address);
        if (!ward || !wards.has(ward)) {
          outside++;
          continue;
        }
        rooms.set(room.id, { ...room, ward });
      }
      if (!result.more || !result.buildings) break;
    }
  }
  const { picked, duplicates, listed } = pickEheyaRooms([...rooms.values()], { known, isListed });
  log(
    `いい部屋ネット: ${names.length} 駅（駅コード ${targets.length} 件）の検索結果 ${pages} ページから、条件に合う掲載を ${rooms.size} 件見つけました` +
      `（同じ部屋の別の掲載 ${duplicates} 件、ほかのサイトにもある ${listed} 部屋${outside ? `、取得するエリアの外の ${outside} 件` : ''}を除いて、${picked.length} 部屋）。`,
  );

  // 2. 詳細を付ける。保存済みで、賃料が変わっていなければ使い回す。新しく読むのは 1 回の上限まで
  const limit = Math.max(0, config.eheyaDetailsPerRun ?? DETAILS_PER_RUN);
  const now = Date.now();
  const keptDetails = {};
  const keptWaiting = {};
  const out = [];
  let fetched = 0;
  let skipped = 0;
  let far = 0;
  let blocked = null;
  for (const room of picked) {
    const firstSeen = room.id in waiting ? waiting[room.id] : firstSeenOf(room.id, room);
    let detail = details[room.id];
    const fresh = detail && detail.rent === room.rent && now - Date.parse(detail.fetchedAt) < DETAIL_MAX_AGE_MS;
    if (!fresh && fetched < limit && !blocked) {
      try {
        const parsed = parseEheyaDetail(await client.get(new URL(room.url).pathname));
        fetched++;
        if (fetched % 50 === 0) log(`いい部屋ネット: 詳細を ${fetched} 件取得しました。`);
        if (!parsed) {
          skipped++;
          continue;
        }
        detail = { ...parsed, rent: room.rent, fetchedAt: new Date().toISOString() };
      } catch (err) {
        if (err instanceof BlockedError) {
          // アクセスを断られたら、そこでやめる（ここまでに読めた分と、保存済みの分は使う）
          blocked = err;
        } else {
          // 募集が終わったばかりの部屋など。詳細が無いと設備や二人入居の可否が分からないので、その部屋は載せない
          skipped++;
          if (!(err instanceof NotFoundError)) log(`いい部屋ネット: ${room.name} の詳細を取得できませんでした（${err?.message ?? err}）。`);
          continue;
        }
      }
    }
    if (!detail) {
      // まだ詳細を読めていない部屋。次の回に読む
      keptWaiting[room.id] = firstSeen;
      continue;
    }
    keptDetails[room.id] = detail;
    const property = toEheyaProperty(room, detail, config, firstSeen);
    if (property && !nearestIsOneOf(property.access, names)) far++;
    else if (property) out.push(property);
  }

  // 3. いま掲載されている部屋の分だけ、詳細の保存を残す
  await mkdir(dirname(DETAILS_PATH), { recursive: true });
  await writeFile(DETAILS_PATH, JSON.stringify({ details: keptDetails, waiting: keptWaiting }));
  const left = Object.keys(keptWaiting).length;
  log(
    `いい部屋ネット: ${out.length} 部屋（詳細の新規取得 ${fetched} 件、取得できず除外 ${skipped} 件${far ? `、最寄り駅が別の駅の ${far} 部屋は除外` : ''}` +
      `${left ? `、詳細をまだ読めていない ${left} 部屋は次の回に読みます` : ''}）。`,
  );
  if (blocked) log(`いい部屋ネット: 詳細の取得を途中でやめました: ${blocked.message}`);
  return out;
}
