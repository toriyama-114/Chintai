// D-ROOM（大和リビング）の賃貸を取得する。scripts/fetch-suumo.mjs の fetchAll から呼ばれる。
//
// 一覧で条件に合う部屋を絞ってから、その部屋の詳細ページ（敷金・礼金・階・設備など）を取得する。
// 一度取得した詳細は public/data/droom-details.json に保存して使い回すので、2 回目以降は新着分だけになる。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BlockedError, NotFoundError, createClient } from '../suumo/client.mjs';
import { parseDroomDetail, parseDroomList } from './parse.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DETAILS_PATH = resolve(ROOT, 'public/data/droom-details.json');
const ORIGIN = 'https://www.droom-daiwaliving.net';
const PAGE_SIZE = 100;
/** 都道府県コード → URL のパス。いまは東京都だけ対応 */
const PREF_PATH = { 13: 'tokyo' };
/** 保存した詳細を使い回す日数。過ぎたら取り直す */
const DETAIL_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const LAYOUT_CODES = {
  ワンルーム: [1], '1R': [1], '1K': [3], '1DK': [4], '1LDK': [6], '2K': [7], '2DK': [8], '2LDK': [9], '3K': [10], '3DK': [11],
  '3LDK': [12], '4K': [13], '4DK': [14], '4LDK': [15], '5K以上': [16, 17, 18, 19],
};
const RENT_VALUES = [20000, 25000, 30000, 35000, 40000, 45000, 50000, 55000, 60000, 65000, 70000, 75000, 80000, 85000, 90000, 95000, 100000, 105000, 110000, 115000, 120000, 125000, 130000, 135000, 140000, 145000, 150000, 155000, 160000, 165000, 170000, 175000, 180000, 185000, 190000, 195000, 200000, 300000, 500000];
const AREA_LOWER = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70];
const AREA_UPPER = [10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100];
const WALK_VALUES = [1, 3, 5, 8, 10, 15];
const AGE_VALUES = [1, 3, 5, 10, 20];

/**
 * 取得条件の features のうち、D-ROOM では「設備欄に書かれていない」ことを理由に除外しないもの。
 * D-ROOM の設備欄は「バス・トイレ別」を書いていない部屋が多く（築浅の 2LDK でも記載なし）、
 * 記載の有無で絞ると、実際には条件を満たす部屋を大量に落としてしまうため。
 */
const NOT_ALWAYS_LISTED = new Set(['bt']);

const snapUp = (values, v) => (v == null ? null : values.find((x) => x >= v) ?? null);
const snapDown = (values, v) => (v == null ? null : [...values].reverse().find((x) => x <= v) ?? null);

/**
 * 一覧ページのパス。サイト側で指定できる条件は取得条件より粗いので、広めに指定して、
 * 取得後に matchesConfig で正確に絞り込む。
 */
export function buildDroomListPath(area, config, pageIndex) {
  const pref = PREF_PATH[Number(area.ta)];
  if (!pref) return null;
  const q = new URLSearchParams();
  q.append('city[]', area.sc);
  q.set('amount', String(PAGE_SIZE));
  const rentMin = snapDown(RENT_VALUES, config.rentMin == null ? null : config.rentMin * 10000);
  const rentMax = snapUp(RENT_VALUES, config.rentMax == null ? null : config.rentMax * 10000);
  if (rentMin != null) q.set('rcl', String(rentMin));
  if (rentMax != null) q.set('rcu', String(rentMax));
  if (config.inclFee) q.set('cff', 'Y');
  const areaMin = snapDown(AREA_LOWER, config.areaMin);
  const areaMax = snapUp(AREA_UPPER, config.areaMax);
  if (areaMin != null) q.set('sqml', String(areaMin));
  if (areaMax != null) q.set('sqmu', String(areaMax));
  for (const layout of config.layouts ?? []) for (const code of LAYOUT_CODES[layout] ?? []) q.append('rl[]', String(code));
  const walk = snapUp(WALK_VALUES, config.walkMax);
  if (walk != null) q.set('walk', String(walk));
  const age = snapUp(AGE_VALUES, config.ageMax);
  if (age != null) q.set('stdt', String(age));
  if (pageIndex > 0) q.set('page_num', String(pageIndex));
  return `/${pref}/list/?${q}`;
}

/** 取得条件（fetch.config.json）に、一覧から分かる範囲で合っているか */
export function matchesConfig(room, config) {
  const price = config.inclFee ? room.rent + room.fee : room.rent;
  if (config.rentMin != null && price < config.rentMin * 10000) return false;
  if (config.rentMax != null && price > config.rentMax * 10000) return false;
  if (config.areaMin != null && room.area < config.areaMin) return false;
  if (config.areaMax != null && room.area > config.areaMax) return false;
  if (config.ageMax != null && (room.age ?? 0) > config.ageMax) return false;
  if (config.walkMax != null && room.access[0].walk > config.walkMax) return false;
  if (config.layouts?.length) {
    const wanted = config.layouts.map((l) => (l === 'ワンルーム' ? '1R' : l === '5K以上' || /^4/.test(l) ? '4LDK' : l));
    if (!wanted.includes(room.layout)) return false;
  }
  return true;
}

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return fallback;
  }
}

/**
 * D-ROOM の物件を取得して、アプリが読む形の配列で返す。
 * firstSeenOf(id) は、その物件を初めて見つけた日（前回のデータから引き継ぐ）を返す関数。
 */
export async function fetchDroom({ config, areas, firstSeenOf, log, maxPages }) {
  const client = createClient({ origin: ORIGIN, site: 'D-ROOM', delayMs: Math.max(2000, config.delayMs ?? 3000), log });
  const details = await readJson(DETAILS_PATH, {});

  // 1. 一覧から、条件に合う部屋を集める
  const rooms = new Map();
  let pages = 0;
  for (const area of areas) {
    if (!buildDroomListPath(area, config, 0)) {
      log(`D-ROOM: ${area.name} は対応していない都道府県のため取得しません。`);
      continue;
    }
    for (let pageIndex = 0; pageIndex < (maxPages ?? 50); pageIndex++) {
      const result = parseDroomList(await client.get(buildDroomListPath(area, config, pageIndex)));
      pages++;
      for (const room of result.rooms) {
        if (!rooms.has(room.id) && matchesConfig(room, config)) rooms.set(room.id, { ...room, ward: area.name });
      }
      if (result.buildings < PAGE_SIZE) break;
    }
  }
  log(`D-ROOM: 一覧 ${pages} ページから、条件に合う ${rooms.size} 部屋を見つけました。`);

  // 2. 詳細（敷金・礼金・階・設備など）を付ける。保存済みで、賃料が変わっていなければ使い回す
  const now = Date.now();
  const kept = {};
  const out = [];
  let fetched = 0;
  let skipped = 0;
  for (const room of rooms.values()) {
    let detail = details[room.id];
    const fresh = detail && detail.rent === room.rent && now - Date.parse(detail.fetchedAt) < DETAIL_MAX_AGE_MS;
    if (!fresh) {
      try {
        const html = await client.get(new URL(room.url).pathname);
        detail = { ...parseDroomDetail(html, room.rent), rent: room.rent, fetchedAt: new Date().toISOString() };
        fetched++;
        if (fetched % 50 === 0) log(`D-ROOM: 詳細を ${fetched} 件取得しました。`);
      } catch (err) {
        if (err instanceof BlockedError) throw err;
        // 募集が終わったばかりの部屋など。詳細が無いと敷金・礼金が分からないので、その部屋は載せない
        skipped++;
        if (!(err instanceof NotFoundError)) log(`D-ROOM: ${room.name} ${room.room} の詳細を取得できませんでした（${err?.message ?? err}）。`);
        continue;
      }
    }
    kept[room.id] = detail;

    if (config.types?.length && !config.types.includes(detail.type)) continue;
    const floor = detail.floor;
    const features = new Set(detail.features);
    if (floor != null && floor >= 2) features.add('f2');
    if (floor != null && room.floors != null && room.floors >= 2 && floor === room.floors) features.add('top');
    if (detail.deposit === 0) features.add('nodep');
    if (detail.keyMoney === 0) features.add('nokey');
    if ((config.features ?? []).some((f) => !features.has(f) && !NOT_ALWAYS_LISTED.has(f))) continue;

    out.push({
      id: room.id,
      source: 'droom',
      url: room.url,
      name: room.name,
      room: room.room,
      ward: room.ward,
      address: room.address,
      access: room.access,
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
      floors: room.floors ?? 1,
      direction: detail.direction,
      twoOk: null,
      features: [...features],
      firstSeen: firstSeenOf(room.id),
      moveIn: detail.moveIn ?? room.moveIn,
      plan: room.plan,
      image: room.image,
    });
  }

  // 3. いま掲載されている部屋の分だけ、詳細の保存を残す
  await mkdir(dirname(DETAILS_PATH), { recursive: true });
  await writeFile(DETAILS_PATH, JSON.stringify(kept));
  log(`D-ROOM: ${out.length} 部屋（詳細の新規取得 ${fetched} 件、保存済みの再利用 ${rooms.size - fetched - skipped} 件、取得できず除外 ${skipped} 件）。`);
  return out;
}
