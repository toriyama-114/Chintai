// こだわり条件（設備）を、SUUMO の全物件に付けるための処理。
//
// SUUMO の一覧ページには設備が載っていない。そこで「設備 X で絞り込んだ一覧」を取り直し、
// そこに出てきた部屋に X を付ける（= 設備 1 つにつき、一覧をもう 1 周する）。
// 設備は部屋ごとにほとんど変わらないので、一度調べた結果は次回以降の取得に引き継ぐ。
// 新しく見つかった部屋だけは、詳細ページから設備を読む（fetch-suumo.mjs）。
import { parseList } from './parse.mjs';

/** 一覧の情報（階・敷金・礼金）から計算できる条件。取得のたびに計算し直すので、調べたり引き継いだりしない */
export const COMPUTED_FEATURES = ['f2', 'top', 'nodep', 'nokey'];

/**
 * 同じ部屋を見分けるキー（所在地・階・賃料・間取り・面積・築年数）。
 * 同じ部屋が別の不動産会社から別の ID で載ることがあるので、ID が違ってもこのキーが同じなら同じ部屋として扱う。
 * 一覧から読んだ部屋と、保存してある物件データのどちらからでも同じ値になる。
 */
export const roomKey = (r) => [r.address, r.floor, r.rent, r.layoutLabel, r.area, r.age ?? 0].join('|');

/**
 * 建物の構造。SUUMO の一覧は構造（kz）でも絞り込めるので、設備と同じやり方で全物件に付ける。
 * 4 つを合わせると全物件になる。
 * 同じ部屋を別々の不動産会社が違う構造で載せていることがあるので、件数の多いものから調べる
 * （食い違ったときに、多いほうの区分を優先するため。applyStructure を参照）。
 */
export const STRUCT_SCANS = [
  { id: 'rc', kz: '1', label: '鉄筋系' },
  { id: 'steel', kz: '2', label: '鉄骨系' },
  { id: 'wood', kz: '3', label: '木造' },
  { id: 'other', kz: '4', label: 'ブロック・その他' },
];
const GROUP_LABELS = new Set(STRUCT_SCANS.map((s) => s.label));

/**
 * 設備 feature（または追加の絞り込み query）で絞り込んだ一覧を最後まで読み、出てきた部屋の ID とキーを集める。
 * query は一覧の URL に足すクエリ（構造の「kz=1」など）。label はログに出す名前。
 */
export async function scanFeature({
  client,
  areas,
  config,
  feature = null,
  query = '',
  label = `設備 ${feature}`,
  buildListPath,
  pageLimit,
  pageSize,
  log = () => {},
  parse = parseList,
}) {
  const ids = new Set();
  const keys = new Set();
  let pages = 0;
  const scanConfig = feature ? { ...config, features: [...new Set([...(config.features ?? []), feature])] } : config;
  const pathOf = (area, page) => buildListPath(area, scanConfig, page) + (query ? `&${query}` : '');
  for (const area of areas) {
    let page = 1;
    for (; page <= pageLimit; page++) {
      const result = parse(await client.get(pathOf(area, page)));
      pages++;
      for (const room of result.rooms) {
        ids.add(room.id);
        keys.add(roomKey(room));
      }
      if (result.buildings < pageSize) break;
    }
    if (page > pageLimit) throw new Error(`${area.name} が ${pageLimit} ページを超えたため、${label}を最後まで調べられませんでした。`);
    log(`${label}: ${area.name} まで完了（${pages} ページ・${ids.size.toLocaleString('ja-JP')} 部屋）`);
  }
  return { ids, keys, pages };
}

/** scanFeature の結果を物件データに反映する（SUUMO の物件だけ）。付けた件数を返す。 */
export function applyScan(properties, feature, hits) {
  let tagged = 0;
  for (const p of properties) {
    if ((p.source ?? 'suumo') !== 'suumo') continue;
    if (!hits.ids.has(p.id) && !hits.keys.has(roomKey(p))) continue;
    tagged++;
    if (!p.features.includes(feature)) p.features = [...p.features, feature];
  }
  return tagged;
}

/**
 * 構造で絞り込んだ一覧に出てきた部屋に、構造（鉄筋系・鉄骨系 など）を付ける（SUUMO の物件だけ）。付けた件数を返す。
 * - 詳細ページから読んだ細かい構造（鉄筋コン など）がすでにあれば、そちらを残す。
 * - その部屋の ID が一覧に出てきたら、その区分で確定する（1 つの ID は 1 つの区分にしか出ない）。
 * - ID は違うが同じ部屋（別の不動産会社の掲載）が出てきただけなら、まだ構造が分からない部屋にだけ付ける。
 *   掲載によって構造が食い違うことがあるので、ID が一致した区分を優先する。
 */
export function applyStructure(properties, label, hits) {
  let tagged = 0;
  for (const p of properties) {
    if ((p.source ?? 'suumo') !== 'suumo') continue;
    if (hits.ids.has(p.id)) {
      tagged++;
      if (!p.structure || GROUP_LABELS.has(p.structure)) p.structure = label;
    } else if (hits.keys.has(roomKey(p))) {
      tagged++;
      if (!p.structure) p.structure = label;
    }
  }
  return tagged;
}

/**
 * 前回のデータから設備の情報を引き継ぐための索引。
 * 返す関数に部屋を渡すと、前回その部屋に付いていた { features, fx, structure } を返す（初めて見る部屋なら null）。
 * fx: true = 詳細ページから設備を読んだ / false = まだ読めていない（次回読む）/ 無し = 設備ごとの調査で分かっている
 */
export function carryOver(previousProperties) {
  const byId = new Map();
  const byKey = new Map();
  for (const p of previousProperties) {
    if ((p.source ?? 'suumo') !== 'suumo') continue;
    const kept = { features: p.features.filter((f) => !COMPUTED_FEATURES.includes(f)), fx: p.fx, structure: p.structure ?? null };
    byId.set(p.id, kept);
    byKey.set(roomKey(p), kept);
  }
  return (room) => byId.get(room.id) ?? byKey.get(roomKey(room)) ?? null;
}

/**
 * 前回までの調査結果（設備 ID → 調べ終えた日時）のうち、いまも調べる対象になっている設備の分だけを残す。
 * scanFeatures から外した設備は、ここで外れてアプリの選択肢に出なくなる（物件に付けた設備そのものは残す）。
 */
export function keptScans(previousScan, scanList) {
  return Object.fromEntries(Object.entries(previousScan ?? {}).filter(([feature]) => scanList.includes(feature)));
}

/** 条件やエリアが前回と違えば、調べた結果は使い回せない（対象の部屋が大きく入れ替わるため） */
export function sameScope(previous, conditions, areaNames) {
  if (!previous) return false;
  const names = (previous.areas ?? []).map((a) => a.name);
  return JSON.stringify(previous.conditions) === JSON.stringify(conditions) && JSON.stringify(names) === JSON.stringify(areaNames);
}
