// ハウスメイト（ハウスメイトナビ）の賃貸を取得する。scripts/fetch-suumo.mjs の fetchAll から呼ばれる。
//
// - 取得するのは、fetch.config.json の stations に挙げた駅だけ（区の全域は読まない）。
//   駅名から、その駅を通るすべての路線の「駅コード」を引き、駅ごとの検索結果を読む。
//   載せるのは、最寄り駅がその駅の部屋だけ（検索結果には、近くの別の駅のほうが近い部屋も混ざる）。
// - 駅コードの表（東京都の全路線）は public/data/housemate-stations.json に保存して 30 日使い回す。
// - 検索結果で条件に合う部屋を絞ってから、その部屋の詳細ページ（交通・敷金・礼金・種類・設備・二人入居の可否）を読む。
//   一度読んだ詳細は public/data/housemate-details.json に保存して使い回すので、2 回目以降は新着分だけになる。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchesConfig } from '../droom/fetch.mjs';
import { BlockedError, NotFoundError, createClient } from '../suumo/client.mjs';
import { parseHousemateDetail, parseHousemateLines, parseHousemateList, parseHousemateStations } from './parse.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DETAILS_PATH = resolve(ROOT, 'public/data/housemate-details.json');
const STATIONS_PATH = resolve(ROOT, 'public/data/housemate-stations.json');
const ORIGIN = 'https://www.housemate-navi.jp';
/** 都道府県コード。いまは東京都だけ対応 */
const PREF = '13';
/** 検索結果 1 ページの建物の数（サイトで選べるのは 10 か 20） */
const PAGE_SIZE = 20;
/** 1 駅あたりのページ数の上限（暴走防止）。ふつうは「次へ」が無くなって先に終わる */
const SAFETY_PAGES = 50;
/** 保存した詳細・駅コードの表を使い回す日数。過ぎたら取り直す */
const DETAIL_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const STATIONS_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** 取得条件の間取り → サイトの間取りの区分 */
const LAYOUT_CODES = {
  ワンルーム: ['OneRoom'],
  '1R': ['OneRoom'],
  '1K': ['1K', '1SK'],
  '1DK': ['1DK', '1SDK', '1LK'],
  '1LDK': ['1LDK', '1SLDK'],
  '2K': ['2K', '2SK'],
  '2DK': ['2DK', '2SDK', '2LK'],
  '2LDK': ['2LDK', '2SLDK'],
  '3K': ['3K', '3SK'],
  '3DK': ['3DK', '3SDK', '3LK'],
  '3LDK': ['3LDK', '3SLDK'],
};
const LAYOUT_4_OR_MORE = ['4K', '4SK', '4DK', '4SDK', '4LK', '4LDK', '4SLDK'];
const RENT_LOWER = [30000, 35000, 40000, 45000, 50000, 55000, 60000, 65000, 70000, 75000, 80000, 85000, 90000, 95000, 100000, 110000, 120000, 130000, 140000, 150000, 160000, 170000, 180000, 190000, 200000];
const RENT_UPPER = [...RENT_LOWER, 300000, 500000, 1000000];
const AREA_LOWER = [20, 25, 30, 35, 40, 45, 50, 55, 60, 70];
const AREA_UPPER = [25, 30, 35, 40, 45, 50, 55, 60, 70, 80, 90, 100];
const BUILDING_CODES = { mansion: ['1'], apartment: ['2'], house: ['3', '4', '5'] };
/** 取得条件の features のうち、サイトの検索で絞り込めるもの（こだわり条件 ID → サイトの設備コード） */
const EQUIPMENT_CODES = {
  bt: 'BT_separate',
  sysk: 'system_kitchen',
  reheat: 'oidaki',
  sink: 'lavatory_independence',
  dryer: 'bathroom_dryer',
  net: 'internet_free',
  monitor: 'tv_doorphone',
  wic: 'walk_in',
  ev: 'elevator',
  washlet: 'spray_toilet',
  box: 'delivery_locker',
};

const snapUp = (values, v) => (v == null ? null : values.find((x) => x >= v) ?? null);
const snapDown = (values, v) => (v == null ? null : [...values].reverse().find((x) => x <= v) ?? null);

/** 駅名の表記ゆれ（「ヶ・ケ」「ノ・の・之」など）をそろえる。src/data/stations.ts の stationKey と同じ規則 */
export const stationKey = (name) => name.replace(/駅$/, '').replace(/[ヶケが]/g, 'ケ').replace(/[ノの之]/g, 'ノ').replace(/ッ/g, 'ツ');

/**
 * 駅の検索結果のパス。start は何件目からか（1 始まり）。
 * サイト側で指定できる条件は取得条件より粗いので、広めに指定して、取得後に正確に絞り込む。
 */
export function buildHousemateListPath(station, config, start = 1) {
  const q = new URLSearchParams({ pref_cd: PREF, railway_line_cd: station.line, station_cd: station.code });
  const layouts = [...new Set((config.layouts ?? []).flatMap((l) => LAYOUT_CODES[l] ?? LAYOUT_4_OR_MORE))];
  if (layouts.length) q.set('room_layout_type', layouts.join(','));
  const rentMin = snapDown(RENT_LOWER, config.rentMin == null ? null : config.rentMin * 10000);
  const rentMax = snapUp(RENT_UPPER, config.rentMax == null ? null : config.rentMax * 10000);
  if (rentMin != null) q.set('rent_amount_lower', String(rentMin));
  if (rentMax != null) q.set('rent_amount_upper', String(rentMax));
  if (config.inclFee) q.set('rent_total', '1');
  const areaMin = snapDown(AREA_LOWER, config.areaMin);
  const areaMax = snapUp(AREA_UPPER, config.areaMax);
  if (areaMin != null) q.set('square_lower', String(areaMin));
  if (areaMax != null) q.set('square_upper', String(areaMax));
  const types = [...new Set((config.types ?? []).flatMap((t) => BUILDING_CODES[t] ?? []))];
  if (types.length) q.set('building_type', types.join(','));
  const equipment = (config.features ?? []).map((f) => EQUIPMENT_CODES[f]).filter(Boolean);
  if (equipment.length) q.set('equipment_and', equipment.join(','));
  q.set('count', String(PAGE_SIZE));
  // 並び順を決めておく（賃料の安い順）。読んでいる途中で順番が変わると、ページの境目で部屋を読み落とすため
  q.set('order', '1');
  q.set('orderfield', '4');
  q.set('vacant_div', '3,4');
  q.set('start', String(start));
  return `/look/result?${q}`;
}

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return fallback;
  }
}

/** 東京都の全路線の駅コードの表。保存済みで新しければそれを使い、無ければ路線ごとの駅の一覧を読んで作る。 */
async function stationTable(client, log, now = Date.now()) {
  const saved = await readJson(STATIONS_PATH, null);
  if (saved?.stations?.length && now - Date.parse(saved.fetchedAt) < STATIONS_MAX_AGE_MS) return saved.stations;
  const lines = parseHousemateLines(await client.get(`/list/railway/${PREF}`));
  if (!lines.length) throw new Error('路線の一覧を読み取れませんでした（ページの作りが変わった可能性があります）。');
  log(`ハウスメイト: 駅コードの表を作ります（${lines.length} 路線・約 ${Math.ceil((lines.length * 3) / 60)} 分。30 日使い回します）。`);
  const stations = [];
  for (const line of lines) {
    for (const s of parseHousemateStations(await client.get(`/list/station/${PREF}/${line.code}/`))) stations.push({ ...s, lineName: line.name });
  }
  if (!stations.length) throw new Error('駅の一覧を読み取れませんでした（ページの作りが変わった可能性があります）。');
  await mkdir(dirname(STATIONS_PATH), { recursive: true });
  await writeFile(STATIONS_PATH, JSON.stringify({ fetchedAt: new Date(now).toISOString(), stations }));
  return stations;
}

/**
 * 駅名の一覧 → 検索する駅（同じ名前の駅を、通っている路線の数だけ）。
 * → { targets: [{ line, code, name, lineName }], unknown: 表に無かった駅名 }
 */
export function resolveStations(names, table) {
  const byKey = new Map();
  for (const s of table) {
    const list = byKey.get(stationKey(s.name));
    if (list) list.push(s);
    else byKey.set(stationKey(s.name), [s]);
  }
  const targets = new Map();
  const unknown = [];
  for (const name of new Set(names)) {
    const hits = byKey.get(stationKey(name));
    if (!hits) unknown.push(name);
    else for (const s of hits) targets.set(s.code, s);
  }
  return { targets: [...targets.values()], unknown };
}

/**
 * 最寄り駅（徒歩がいちばん短い駅。バス便は徒歩で行ける駅より後）が、挙げた駅のどれかか。
 * 駅の検索結果には、その駅が 2 番目・3 番目に近い部屋や、近くの別の駅の部屋も混ざるので、これで絞る。
 */
export function nearestIsOneOf(access, names) {
  const wanted = new Set(names.map(stationKey));
  const order = (a) => (a.bus ? 1000 : 0) + a.walk;
  const best = Math.min(...access.map(order));
  return access.some((a) => order(a) === best && wanted.has(stationKey(a.station)));
}

/** 「東京都目黒区架空町2」→「目黒区」 */
const wardOf = (address) => (address.match(/^東京都(.+?[区市町村])/) ?? [])[1] ?? null;

/** 詳細ページの見出し（「建物名 部屋番号」）から、部屋番号だけを取り出す */
function roomNumber(title, name) {
  if (title.startsWith(name)) return title.slice(name.length).trim().replace(/号室$/, '');
  const last = title.split(/\s+/).pop() ?? '';
  return /^[\dA-Za-z-]+$/.test(last) ? last : '';
}

/** 検索結果の部屋と詳細 → アプリが読む形の物件。取得条件（種類・必須の設備）に合わなければ null。 */
export function toHousemateProperty(room, detail, config, firstSeen) {
  if (config.types?.length && !config.types.includes(detail.type)) return null;
  const floor = detail.floor ?? room.floor;
  const floors = room.floors ?? detail.floors ?? 1;
  // サイトの検索で絞り込んだ設備（EQUIPMENT_CODES）は、設備欄の書き方にかかわらず「ある」として扱う
  const features = new Set([...detail.features, ...(config.features ?? []).filter((f) => EQUIPMENT_CODES[f])]);
  if (room.isNow) features.add('now');
  if (floor != null && floor >= 2) features.add('f2');
  if (floor != null && floors >= 2 && floor === floors) features.add('top');
  if (detail.deposit === 0) features.add('nodep');
  if (detail.keyMoney === 0) features.add('nokey');
  if ((config.features ?? []).some((f) => !features.has(f))) return null;
  return {
    id: room.id,
    source: 'housemate',
    url: room.url,
    name: room.name,
    room: roomNumber(detail.title ?? '', room.name),
    ward: room.ward,
    address: room.address,
    access: detail.access?.length ? detail.access : room.access,
    rent: room.rent,
    fee: room.fee,
    deposit: detail.deposit,
    keyMoney: detail.keyMoney,
    layout: room.layout,
    layoutLabel: room.layoutLabel,
    area: room.area,
    age: room.age ?? 0,
    type: detail.type,
    structure: detail.structure,
    floor,
    floors,
    direction: detail.direction,
    twoOk: detail.twoOk,
    features: [...features],
    firstSeen,
    moveIn: detail.moveIn,
    // 間取り図は、詳細ページの写真の中でどれなのか見分けられないので持たない
    plan: null,
    image: room.image ?? detail.image,
  };
}

/**
 * ハウスメイトの物件を取得して、アプリが読む形の配列で返す。
 * stations は駅名の一覧（fetch.config.json の stations）、areas は取得するエリア（それ以外の市区町村の部屋は載せない）。
 * firstSeenOf(id) は、その物件を初めて見つけた日（前回のデータから引き継ぐ）を返す関数。
 */
export async function fetchHousemate({ config, stations: names = [], areas, firstSeenOf, log, maxPages }) {
  if (!names.length) {
    log('ハウスメイト: fetch.config.json の stations に駅が無いので、取得しません。');
    return [];
  }
  const client = createClient({ origin: ORIGIN, site: 'ハウスメイト', delayMs: Math.max(2000, config.delayMs ?? 3000), log });
  const details = await readJson(DETAILS_PATH, {});
  const { targets, unknown } = resolveStations(names, await stationTable(client, log));
  if (unknown.length) log(`ハウスメイト: 駅の一覧に無い駅は取得しません: ${unknown.join('・')}`);
  if (!targets.length) return [];

  // 1. 駅ごとの検索結果から、条件に合う部屋を集める（同じ部屋が複数の駅・路線に出てくるので、ID でまとめる）
  const wards = new Set(areas.map((a) => a.name));
  const rooms = new Map();
  let pages = 0;
  let outside = 0;
  for (const station of targets) {
    let start = 1;
    for (let page = 0; page < (maxPages ?? SAFETY_PAGES); page++) {
      const result = parseHousemateList(await client.get(buildHousemateListPath(station, config, start)));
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
      // 次のページの始まりは、サイトの「次へ」のリンクに合わせる（進まないリンクなら、同じページを読み続けないようにやめる）
      const next = result.nextStart ?? start + PAGE_SIZE;
      if (next <= start) break;
      start = next;
    }
  }
  log(`ハウスメイト: ${names.length} 駅（路線ごとに ${targets.length} 件）の検索結果 ${pages} ページから、条件に合う ${rooms.size} 部屋を見つけました${outside ? `（取得するエリアの外の ${outside} 部屋は除外）` : ''}。`);

  // 2. 詳細を付ける。保存済みで、賃料が変わっていなければ使い回す
  const now = Date.now();
  const kept = {};
  const out = [];
  let fetched = 0;
  let skipped = 0;
  let far = 0;
  for (const room of rooms.values()) {
    let detail = details[room.id];
    const fresh = detail && detail.rent === room.rent && now - Date.parse(detail.fetchedAt) < DETAIL_MAX_AGE_MS;
    if (!fresh) {
      try {
        const html = await client.get(new URL(room.url).pathname);
        detail = { ...parseHousemateDetail(html, room.rent), rent: room.rent, fetchedAt: new Date().toISOString() };
        fetched++;
        if (fetched % 50 === 0) log(`ハウスメイト: 詳細を ${fetched} 件取得しました。`);
      } catch (err) {
        if (err instanceof BlockedError) throw err;
        // 募集が終わったばかりの部屋など。詳細が無いと敷金・礼金や種類が分からないので、その部屋は載せない
        skipped++;
        if (!(err instanceof NotFoundError)) log(`ハウスメイト: ${room.name} の詳細を取得できませんでした（${err?.message ?? err}）。`);
        continue;
      }
    }
    kept[room.id] = detail;
    const property = toHousemateProperty(room, detail, config, firstSeenOf(room.id));
    if (property && !nearestIsOneOf(property.access, names)) far++;
    else if (property) out.push(property);
  }

  // 3. いま掲載されている部屋の分だけ、詳細の保存を残す
  await mkdir(dirname(DETAILS_PATH), { recursive: true });
  await writeFile(DETAILS_PATH, JSON.stringify(kept));
  log(`ハウスメイト: ${out.length} 部屋（詳細の新規取得 ${fetched} 件、保存済みの再利用 ${rooms.size - fetched - skipped} 件、取得できず除外 ${skipped} 件${far ? `、最寄り駅が別の駅の ${far} 部屋は除外` : ''}）。`);
  return out;
}
