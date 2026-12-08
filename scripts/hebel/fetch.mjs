// ヘーベルメゾン（旭化成不動産レジデンス）の賃貸を取得する。scripts/fetch-suumo.mjs の fetchAll から呼ばれる。
//
// - 管理会社のサイトなので、D-ROOM と同じく取得するエリア（areas）の部屋をすべて取る。
//   サイトの検索は東京都全体で条件を付けて読み、取得するエリアの外の部屋を除く（区ごとに読むよりページが少ない）。
// - 検索結果で条件に合う部屋を絞ってから、詳細ページ（種類・構造・向き・階建て・設備）を読む。
//   1 回に読む件数には上限があり、あふれた分は次の回に読む。一度読んだ詳細は public/data/hebel-details.json に保存して使い回す。
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchesConfig } from '../droom/fetch.mjs';
import { attachDetails } from '../lib/details.mjs';
import { createClient } from '../suumo/client.mjs';
import { ORIGIN, parseHebelDetail, parseHebelList } from './parse.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DETAILS_PATH = resolve(ROOT, 'public/data/hebel-details.json');
/** 都道府県コード。いまは東京都だけ対応 */
const PREF = '13';
/** ページ数の上限（暴走防止）。ふつうは「次へ」が無くなって先に終わる */
const SAFETY_PAGES = 200;
/** 1 回の取得で読む詳細ページの数の上限（既定）。fetch.config.json の hebelDetailsPerRun で変えられる */
const DETAILS_PER_RUN = 300;

/** 取得条件の間取り → サイトの間取りの区分 */
const LAYOUT_CODES = {
  ワンルーム: ['OneRoom'],
  '1R': ['OneRoom'],
  '1K': ['1K', '1SK'],
  '1DK': ['1DK', '1SDK'],
  '1LDK': ['1LDK', '1SLDK'],
  '2K': ['2K', '2SK'],
  '2DK': ['2DK', '2SDK'],
  '2LDK': ['2LDK', '2SLDK'],
};
const LAYOUT_3_OR_MORE = ['3K', '3SK', '3DK', '3SDK', '3LDK', '3SLDK', '4K', '4SK', '4DK', '4SDK', '4LDK', '4SLDK'];
const RENT_LOWER = [30000, 35000, 40000, 45000, 50000, 55000, 60000, 65000, 70000, 75000, 80000, 85000, 90000, 95000, 100000, 110000, 120000, 130000, 140000, 150000, 160000, 170000, 180000, 190000, 200000, 300000, 500000, 1000000];
const RENT_UPPER = RENT_LOWER.slice(1);
const AREA_LOWER = [10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 200];
const AREA_UPPER = AREA_LOWER.slice(1);
/** 取得条件の features のうち、サイトの検索で絞り込めるもの（こだわり条件 ID → サイトの設備コード） */
const EQUIPMENT_CODES = {
  bt: 'BT_separate',
  al: 'autolock',
  monitor: 'tv_doorphone',
  box: 'delivery_locker',
  dryer: 'bathroom_dryer',
  washlet: 'spray_toilet',
  reheat: 'oidaki',
  floor: 'flooring',
  sink: 'lavatory_independence',
  net: 'net_free_rent',
  wic: 'walk_in',
};

const snapUp = (values, v) => (v == null ? null : values.find((x) => x >= v) ?? null);
const snapDown = (values, v) => (v == null ? null : [...values].reverse().find((x) => x <= v) ?? null);

/**
 * 東京都全体の検索結果のパス。start はページ番号（1 始まり）。
 * サイト側で指定できる条件は取得条件より粗いので、広めに指定して、取得後に正確に絞り込む。
 */
export function buildHebelListPath(config, start = 1) {
  const q = new URLSearchParams({ pref_cd: PREF });
  const rentMin = snapDown(RENT_LOWER, config.rentMin == null ? null : config.rentMin * 10000);
  const rentMax = snapUp(RENT_UPPER, config.rentMax == null ? null : config.rentMax * 10000);
  if (rentMin != null) q.set('rent_amount_lower', String(rentMin));
  if (rentMax != null) q.set('rent_amount_upper', String(rentMax));
  if (config.inclFee) q.set('rent_total_upper', '1');
  const layouts = [...new Set((config.layouts ?? []).flatMap((l) => LAYOUT_CODES[l] ?? LAYOUT_3_OR_MORE))];
  if (layouts.length) q.set('room_layout_type', layouts.join(','));
  const areaMin = snapDown(AREA_LOWER, config.areaMin);
  const areaMax = snapUp(AREA_UPPER, config.areaMax);
  if (areaMin != null) q.set('square_lower', String(areaMin));
  if (areaMax != null) q.set('square_upper', String(areaMax));
  const equipment = (config.features ?? []).map((f) => EQUIPMENT_CODES[f]).filter(Boolean);
  if (equipment.length) q.set('equipment_and', equipment.join(','));
  // 並び順を決めておく。読んでいる途中で順番が変わると、ページの境目で部屋を読み落とすため
  q.set('orderfield', '4');
  q.set('order', '1');
  if (start > 1) q.set('start', String(start));
  return `/hebel-rooms/search/list_a/?${q}`;
}

/** 「東京都目黒区架空町2」→「目黒区」 */
const wardOf = (address) => (address.match(/^東京都(.+?[区市町村])/) ?? [])[1] ?? null;

/** 検索結果の部屋と詳細 → アプリが読む形の物件。取得条件（種類・必須の設備）に合わなければ null。 */
export function toHebelProperty(room, detail, config, firstSeen) {
  if (config.types?.length && !config.types.includes(detail.type)) return null;
  const floors = detail.floors ?? room.floor ?? 1;
  // サイトの検索で絞り込んだ設備（EQUIPMENT_CODES）は、設備欄の書き方にかかわらず「ある」として扱う
  const features = new Set([...room.features, ...detail.features, ...(config.features ?? []).filter((f) => EQUIPMENT_CODES[f])]);
  if (room.isNow) features.add('now');
  if (room.floor != null && room.floor >= 2) features.add('f2');
  if (room.floor != null && floors >= 2 && room.floor === floors) features.add('top');
  if (room.deposit === 0) features.add('nodep');
  if (room.keyMoney === 0) features.add('nokey');
  if ((config.features ?? []).some((f) => !features.has(f))) return null;
  return {
    id: room.id,
    source: 'hebel',
    url: room.url,
    name: room.name,
    room: room.room,
    ward: room.ward,
    address: room.address,
    // 近い順（バス便は後ろ）
    access: [...room.access].sort((a, b) => Number(Boolean(a.bus)) - Number(Boolean(b.bus)) || a.walk - b.walk),
    rent: room.rent,
    fee: room.fee,
    deposit: room.deposit,
    keyMoney: room.keyMoney,
    layout: room.layout,
    layoutLabel: room.layoutLabel,
    area: room.area,
    age: room.age ?? 0,
    type: detail.type,
    structure: detail.structure,
    floor: room.floor,
    floors,
    direction: detail.direction,
    twoOk: detail.twoOk,
    features: [...features],
    firstSeen,
    moveIn: detail.moveIn ?? room.moveIn,
    plan: room.plan,
    image: room.image,
  };
}

/**
 * ヘーベルメゾンの物件を取得して、アプリが読む形の配列で返す。
 * areas は取得するエリア（それ以外の市区町村の部屋は載せない）。
 * firstSeenOf(id, room) は、その物件を初めて見つけた日（前回のデータから引き継ぐ）を返す関数。
 */
export async function fetchHebel({ config, areas, firstSeenOf, log, maxPages }) {
  const client = createClient({ origin: ORIGIN, site: 'ヘーベルメゾン', delayMs: Math.max(2000, config.delayMs ?? 3000), log });

  // 1. 検索結果から、条件に合う部屋を集める
  const wards = new Set(areas.map((a) => a.name));
  const rooms = new Map();
  let pages = 0;
  let outside = 0;
  for (let start = 1; start <= (maxPages ?? SAFETY_PAGES); start++) {
    const result = parseHebelList(await client.get(buildHebelListPath(config, start)));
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
  log(`ヘーベルメゾン: 検索結果 ${pages} ページから、条件に合う ${rooms.size} 部屋を見つけました${outside ? `（取得するエリアの外の ${outside} 部屋は除外）` : ''}。`);

  // 2. 詳細を付ける。保存済みで、賃料が変わっていなければ使い回す。新しく読むのは 1 回の上限まで
  return attachDetails({
    rooms: [...rooms.values()],
    path: DETAILS_PATH,
    limit: config.hebelDetailsPerRun ?? DETAILS_PER_RUN,
    label: 'ヘーベルメゾン',
    log,
    read: async (room) => {
      const u = new URL(room.url);
      return parseHebelDetail(await client.get(`${u.pathname}${u.search}`));
    },
    build: (room, detail, firstSeen) => toHebelProperty(room, detail, config, firstSeen),
    firstSeenOf,
  });
}
