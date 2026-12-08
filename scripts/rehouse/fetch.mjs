// 三井のリハウスの賃貸を取得する。scripts/fetch-suumo.mjs の fetchAll から呼ばれる。
//
// - 三井のリハウスの賃貸は、東京都全体でも数百件と少ない（多くは分譲賃貸マンション）。
//   そのため駅に絞らず、取得するエリア（areas）の区の一覧をすべて読む（1 区あたりふつう 1〜3 ページ）。
// - 多くの物件を仲介する不動産会社なので、いい部屋ネット・ピタットハウスと同じく、
//   ほかのサイトですでに集めた部屋は取り込まず、ここにしか無い部屋だけを足す。
// - 残った部屋の詳細ページ（交通・階建て・構造・設備・二人入居の可否）を読む。1 回に読む件数には上限があり、
//   あふれた分は次の回に読む。一度読んだ詳細は public/data/rehouse-details.json に保存して使い回す。
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchesConfig } from '../droom/fetch.mjs';
import { pickEheyaRooms } from '../eheya/fetch.mjs';
import { attachDetails } from '../lib/details.mjs';
import { createClient } from '../suumo/client.mjs';
import { ORIGIN, parseRehouseCities, parseRehouseDetail, parseRehouseList } from './parse.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DETAILS_PATH = resolve(ROOT, 'public/data/rehouse-details.json');
/** 都道府県コード。いまは東京都だけ対応 */
const PREF = '13';
/** 1 区あたりのページ数の上限（暴走防止） */
const SAFETY_PAGES = 30;
/** 1 回の取得で読む詳細ページの数の上限（既定）。fetch.config.json の rehouseDetailsPerRun で変えられる */
const DETAILS_PER_RUN = 300;

/** 区の一覧のパス。page は 1 始まり */
export const rehouseListPath = (cityCode, page = 1) => `/rent/area/prefecture/${PREF}/city/${cityCode}/${page > 1 ? `?page=${page}` : ''}`;

/** 一覧の部屋と詳細 → アプリが読む形の物件。取得条件（種類・必須の設備）に合わなければ null。 */
export function toRehouseProperty(room, detail, config, firstSeen) {
  if (config.types?.length && !config.types.includes(room.type)) return null;
  const floors = detail.floors ?? room.floor ?? 1;
  const direction = detail.direction ?? room.direction;
  const features = new Set(detail.features);
  if (direction?.includes('南')) features.add('south');
  if (room.floor != null && room.floor >= 2) features.add('f2');
  if (room.floor != null && floors >= 2 && room.floor === floors) features.add('top');
  if (room.deposit === 0) features.add('nodep');
  if (room.keyMoney === 0) features.add('nokey');
  if ((config.features ?? []).some((f) => !features.has(f))) return null;
  return {
    id: room.id,
    source: 'rehouse',
    url: room.url,
    name: room.name,
    room: '',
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
    direction,
    twoOk: detail.twoOk,
    features: [...features],
    firstSeen,
    moveIn: detail.moveIn,
    plan: room.plan,
    image: room.image,
  };
}

/**
 * 三井のリハウスの物件を取得して、アプリが読む形の配列で返す。
 * areas は取得するエリア、firstSeenOf(id, room) は初めて見つけた日を返す関数。
 * known は前回までに取り込んだ物件の ID、isListed(room) は「ほかのサイトですでに集めた部屋か」を返す関数。
 */
export async function fetchRehouse({ config, areas, firstSeenOf, known = new Set(), isListed = () => false, log, maxPages }) {
  const client = createClient({ origin: ORIGIN, site: '三井のリハウス', delayMs: Math.max(2000, config.delayMs ?? 3000), log });
  // 区の一覧（件数つき）は、どの区のページにも入っている。最初の区のページを読んで、そこから引く
  const wanted = new Set(areas.map((a) => a.name));
  const cities = parseRehouseCities(await client.get(`/rent/area/prefecture/${PREF}/city/`));
  if (!cities.length) throw new Error('区の一覧を読み取れませんでした（ページの作りが変わった可能性があります）。');
  const targets = cities.filter((c) => wanted.has(c.name) && c.count > 0);

  // 1. 区ごとの一覧から、条件に合う部屋を集める
  const rooms = new Map();
  let pages = 0;
  for (const city of targets) {
    for (let page = 1; page <= (maxPages ?? SAFETY_PAGES); page++) {
      const result = parseRehouseList(await client.get(rehouseListPath(city.code, page)));
      pages++;
      for (const room of result.rooms) {
        if (rooms.has(room.id) || !matchesConfig(room, config)) continue;
        rooms.set(room.id, { ...room, ward: city.name });
      }
      if (page >= result.lastPage || !result.rooms.length) break;
    }
  }
  const { picked, duplicates, listed } = pickEheyaRooms([...rooms.values()], { known, isListed });
  log(
    `三井のリハウス: ${targets.length} 区の一覧 ${pages} ページから、条件に合う掲載を ${rooms.size} 件見つけました` +
      `（同じ部屋の別の掲載 ${duplicates} 件、ほかのサイトにもある ${listed} 部屋を除いて、${picked.length} 部屋）。`,
  );

  // 2. 詳細を付ける。保存済みで、賃料が変わっていなければ使い回す。新しく読むのは 1 回の上限まで
  return attachDetails({
    rooms: picked,
    path: DETAILS_PATH,
    limit: config.rehouseDetailsPerRun ?? DETAILS_PER_RUN,
    label: '三井のリハウス',
    log,
    read: async (room) => parseRehouseDetail(await client.get(new URL(room.url).pathname)),
    build: (room, detail, firstSeen) => toRehouseProperty(room, detail, config, firstSeen),
    firstSeenOf,
  });
}
