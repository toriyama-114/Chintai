// ピタットハウス（スターツ）の賃貸を取得する。scripts/fetch-suumo.mjs の fetchAll から呼ばれる。
//
// - 取得するのは、fetch.config.json の stations に挙げた駅だけ（区の全域は読まない）。
//   駅名から、その駅を通るすべての路線の「路線コード/駅コード」を引き、駅ごとの検索結果を読む。
//   載せるのは、最寄り駅がその駅の部屋だけ（検索結果には、近くの別の駅のほうが近い部屋も混ざる）。
// - 駅コードの表（東京都の全路線）は public/data/pitat-stations.json に保存して 30 日使い回す。
// - ピタットハウスは多くの物件を仲介する不動産会社なので、SUUMO にも載っている部屋が多い。
//   いい部屋ネットと同じく、ほかのサイトですでに集めた部屋は取り込まず、ここにしか無い部屋だけを足す。
// - 残った部屋の詳細ページ（構造・向き・階建て・設備・二人入居の可否）を読む。1 回に読む件数には上限があり、
//   あふれた分は次の回に読む。一度読んだ詳細は public/data/pitat-details.json に保存して使い回す。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchesConfig } from '../droom/fetch.mjs';
import { pickEheyaRooms } from '../eheya/fetch.mjs';
import { nearestIsOneOf, resolveStations } from '../housemate/fetch.mjs';
import { attachDetails } from '../lib/details.mjs';
import { createClient } from '../suumo/client.mjs';
import { ORIGIN, RESIDENTIAL, parsePitatDetail, parsePitatLines, parsePitatList, parsePitatStations } from './parse.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DETAILS_PATH = resolve(ROOT, 'public/data/pitat-details.json');
const STATIONS_PATH = resolve(ROOT, 'public/data/pitat-stations.json');
/** 都道府県コード。いまは東京都だけ対応 */
const PREF = '13';
/** 検索結果 1 ページの建物の数（サイトで選べるのは 20・30・40・50） */
const PAGE_SIZE = 50;
/** 1 駅あたりのページ数の上限（暴走防止） */
const SAFETY_PAGES = 30;
/** 1 回の取得で読む詳細ページの数の上限（既定）。fetch.config.json の pitatDetailsPerRun で変えられる */
const DETAILS_PER_RUN = 300;
const STATIONS_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const PRICES = [
  ...Array.from({ length: 35 }, (_, i) => 30000 + i * 5000),
  250000, 300000, 500000, 1000000,
];
const AREAS = [...Array.from({ length: 17 }, (_, i) => 20 + i * 5), 110, 120, 130, 140, 150, 160, 170, 180, 190, 200];
/** 取得条件の間取り → サイトの間取りの区分（[番号, 値]） */
const PLANS = {
  ワンルーム: [0, '1R'],
  '1R': [0, '1R'],
  '1K': [1, '1K#1SK'],
  '1DK': [2, '1DK#1SDK'],
  '1LDK': [3, '1LDK#1SLDK#1LK#1SLK'],
  '2K': [4, '2K#2SK#2R'],
  '2DK': [5, '2DK#2SDK'],
  '2LDK': [6, '2LDK#2SLDK#2LK#2SLK'],
  '3K': [7, '3K#3SK#3R'],
  '3DK': [8, '3DK#3SDK'],
  '3LDK': [9, '3LDK#3SLDK#3LK#3SLK'],
};
const PLANS_4_OR_MORE = [
  [10, '4K#4SK#4R'],
  [11, '4DK#4SDK'],
  [12, '4LDK#4SLDK#4LK#4SLK#5'],
];
/** 取得条件の features のうち、サイトの検索で絞り込めるもの（こだわり条件 ID → [番号, 値]） */
const KODAWARI = {
  f2: [0, '2階以上'],
  top: [2, '最上階'],
  corner: [3, '角部屋'],
  south: [4, '南向き'],
  ev: [8, 'エレベーター'],
  box: [9, '宅配ボックス'],
  bike: [16, '駐輪場'],
  citygas: [18, '都市ガス'],
  al: [26, 'オートロック'],
  monitor: [27, 'TVモニター付きインターホン'],
  floor: [32, 'フローリング'],
  balcony: [34, 'バルコニー'],
  wash: [39, '室内洗濯機置場'],
  ac: [42, 'エアコン'],
  heat: [43, '床暖房'],
  sysk: [44, 'システムキッチン'],
  counter: [45, 'カウンターキッチン'],
  ih: [46, 'IHコンロ'],
  gas: [47, 'ガスコンロ'],
  stove2: [48, 'コンロ2口以上'],
  bt: [50, 'バス・トイレ別'],
  dryer: [51, '浴室乾燥機'],
  reheat: [52, '追い焚き風呂'],
  sink: [54, '独立洗面台'],
  washlet: [55, '温水洗浄便座'],
  pet: [56, 'ペット相談可'],
  now: [60, '即入居可'],
  share: [62, 'ルームシェア可'],
};

const snapUp = (values, v) => (v == null ? null : values.find((x) => x >= v) ?? null);
const snapDown = (values, v) => (v == null ? null : [...values].reverse().find((x) => x <= v) ?? null);

/**
 * 駅の検索結果のパス。station.code は「路線コード/駅コード」、page は 1 始まり。
 * サイト側で指定できる条件は取得条件より粗いので、広めに指定して、取得後に正確に絞り込む。
 */
export function buildPitatListPath(station, config, page = 1) {
  const q = new URLSearchParams();
  const rentMin = snapDown(PRICES, config.rentMin == null ? null : config.rentMin * 10000);
  const rentMax = snapUp(PRICES, config.rentMax == null ? null : config.rentMax * 10000);
  if (rentMin != null) q.set('cnryFm', String(rentMin));
  if (rentMax != null) q.set('cnryTo', String(rentMax));
  if (config.inclFee) q.set('kkFlg', 'true');
  const plans = new Map((config.layouts ?? []).flatMap((l) => (PLANS[l] ? [PLANS[l]] : PLANS_4_OR_MORE)));
  for (const [i, v] of [...plans].sort((a, b) => a[0] - b[0])) q.set(`floorPlan[${i}]`, v);
  const areaMin = snapDown(AREAS, config.areaMin);
  const areaMax = snapUp(AREAS, config.areaMax);
  if (areaMin != null) q.set('symnDc.from', String(areaMin));
  if (areaMax != null) q.set('symnDc.to', String(areaMax));
  for (const f of config.features ?? []) if (KODAWARI[f]) q.set(`kodawari[${KODAWARI[f][0]}]`, KODAWARI[f][1]);
  q.set('rowCount', String(PAGE_SIZE));
  if (page > 1) q.set('page', String(page));
  return `${RESIDENTIAL}/${PREF}/${station.code}?${q}`;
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
  const lines = parsePitatLines(await client.get(`${RESIDENTIAL}/${PREF}`), PREF);
  if (!lines.length) throw new Error('路線の一覧を読み取れませんでした（ページの作りが変わった可能性があります）。');
  log(`ピタットハウス: 駅コードの表を作ります（${lines.length} 路線・約 ${Math.ceil((lines.length * 3) / 60)} 分。30 日使い回します）。`);
  const stations = [];
  for (const line of lines) {
    for (const s of parsePitatStations(await client.get(`${RESIDENTIAL}/${PREF}/${line.code}`), line.code, PREF)) stations.push({ ...s, lineName: line.name });
  }
  if (!stations.length) throw new Error('駅の一覧を読み取れませんでした（ページの作りが変わった可能性があります）。');
  await mkdir(dirname(STATIONS_PATH), { recursive: true });
  await writeFile(STATIONS_PATH, JSON.stringify({ fetchedAt: new Date(now).toISOString(), stations }));
  return stations;
}

/** 「東京都目黒区架空町2」→「目黒区」 */
const wardOf = (address) => (address.match(/^東京都(.+?[区市町村])/) ?? [])[1] ?? null;

/** 検索結果の部屋と詳細 → アプリが読む形の物件。取得条件（種類・必須の設備）に合わなければ null。 */
export function toPitatProperty(room, detail, config, firstSeen) {
  if (config.types?.length && !config.types.includes(room.type)) return null;
  const floors = detail.floors ?? room.floorsHint ?? room.floor ?? 1;
  // サイトの検索で絞り込んだ設備（KODAWARI）は、設備欄の書き方にかかわらず「ある」として扱う
  const features = new Set([...detail.features, ...(config.features ?? []).filter((f) => KODAWARI[f])]);
  if (room.floor != null && room.floor >= 2) features.add('f2');
  if (room.floor != null && floors >= 2 && room.floor === floors) features.add('top');
  if (room.deposit === 0) features.add('nodep');
  if (room.keyMoney === 0) features.add('nokey');
  if (/即/.test(detail.moveIn ?? '')) features.add('now');
  if ((config.features ?? []).some((f) => !features.has(f))) return null;
  return {
    id: room.id,
    source: 'pitat',
    url: room.url,
    name: room.name,
    room: '',
    ward: room.ward,
    address: room.address,
    // 近い順（バス便は後ろ）。同じ駅が 2 回載っていることがあるので 1 つにする
    access: [...room.access]
      .sort((a, b) => Number(Boolean(a.bus)) - Number(Boolean(b.bus)) || a.walk - b.walk)
      .filter((a, i, list) => list.findIndex((b) => b.line === a.line && b.station === a.station) === i),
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
 * ピタットハウスの物件を取得して、アプリが読む形の配列で返す。
 * stations は駅名の一覧（fetch.config.json の stations）、areas は取得するエリア（それ以外の市区町村の部屋は載せない）。
 * firstSeenOf(id, room) は、その物件を初めて見つけた日（前回のデータから引き継ぐ）を返す関数。
 * known は前回までに取り込んだ物件の ID、isListed(room) は「ほかのサイトですでに集めた部屋か」を返す関数。
 */
export async function fetchPitat({ config, stations: names = [], areas, firstSeenOf, known = new Set(), isListed = () => false, log, maxPages }) {
  if (!names.length) {
    log('ピタットハウス: fetch.config.json の stations に駅が無いので、取得しません。');
    return [];
  }
  const client = createClient({ origin: ORIGIN, site: 'ピタットハウス', delayMs: Math.max(2000, config.delayMs ?? 3000), log });
  const { targets, unknown } = resolveStations(names, await stationTable(client, log));
  if (unknown.length) log(`ピタットハウス: 駅の一覧に無い駅は取得しません: ${unknown.join('・')}`);
  if (!targets.length) return [];

  // 1. 駅ごとの検索結果から、条件に合う部屋を集める（同じ部屋が複数の駅・路線に出てくるので、ID でまとめる）
  const wards = new Set(areas.map((a) => a.name));
  const rooms = new Map();
  let pages = 0;
  let outside = 0;
  let far = 0;
  for (const station of targets) {
    for (let page = 1; page <= (maxPages ?? SAFETY_PAGES); page++) {
      const result = parsePitatList(await client.get(buildPitatListPath(station, config, page)), new Date(), { page, perPage: PAGE_SIZE });
      pages++;
      for (const room of result.rooms) {
        if (rooms.has(room.id) || !matchesConfig(room, config)) continue;
        const ward = wardOf(room.address);
        if (!ward || !wards.has(ward)) {
          outside++;
          continue;
        }
        if (!nearestIsOneOf(room.access, names)) {
          far++;
          continue;
        }
        rooms.set(room.id, { ...room, ward });
      }
      if (!result.more || !result.buildings) break;
    }
  }
  const { picked, duplicates, listed } = pickEheyaRooms([...rooms.values()], { known, isListed });
  log(
    `ピタットハウス: ${names.length} 駅（路線ごとに ${targets.length} 件）の検索結果 ${pages} ページから、条件に合う掲載を ${rooms.size} 件見つけました` +
      `（同じ部屋の別の掲載 ${duplicates} 件、ほかのサイトにもある ${listed} 部屋を除いて、${picked.length} 部屋。` +
      `最寄り駅が別の駅の ${far} 件${outside ? `と、取得するエリアの外の ${outside} 件` : ''}は除外）。`,
  );

  // 2. 詳細を付ける。保存済みで、賃料が変わっていなければ使い回す。新しく読むのは 1 回の上限まで
  return attachDetails({
    rooms: picked,
    path: DETAILS_PATH,
    limit: config.pitatDetailsPerRun ?? DETAILS_PER_RUN,
    label: 'ピタットハウス',
    log,
    read: async (room) => parsePitatDetail(await client.get(new URL(room.url).pathname)),
    build: (room, detail, firstSeen) => toPitatProperty(room, detail, config, firstSeen),
    firstSeenOf,
  });
}
