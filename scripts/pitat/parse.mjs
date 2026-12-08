// ピタットハウス（スターツ）の路線・駅の一覧、検索結果、物件詳細のページから、必要な項目だけを取り出す。
// 検索結果は建物ごとのまとまりで、建物の欄に種類・所在地・交通（複数）・築年月、部屋の欄に階・賃料・敷礼・間取り・面積・画像が載る。
// 構造・向き・階建て・設備・二人入居の可否は載っていないので、それらは詳細ページから読む。
import { ageFromBuilt, normalizeAddress } from '../droom/parse.mjs';
import { featuresFromText } from '../eheya/parse.mjs';
import { normalizeLayout, parseFloor, parseFloors, parseMoney, text, toHalf } from '../suumo/parse.mjs';

export const ORIGIN = 'https://www.pitat.com';
/** 住居用の賃貸の検索（/rent/railroad/1/… は店舗・事務所） */
export const RESIDENTIAL = '/rent/railroad/0';

const clean = (html) => text(html.replace(/<br\s*\/?>/gi, ' ')).replace(/\s+/g, ' ').trim();
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'");
const https = (url) => (url ? (url.startsWith('//') ? `https:${url}` : url) : null);

/** 都道府県の路線の一覧 → [{ code, name }] */
export function parsePitatLines(html, pref = '13') {
  const lines = new Map();
  const re = new RegExp(`href="${RESIDENTIAL}/${pref}/(\\d+)"[^>]*>([\\s\\S]*?)</a>`, 'g');
  for (const [, code, label] of html.matchAll(re)) {
    const name = clean(label).replace(/\s*\(\d+\)$/, '');
    if (!lines.has(code) && name) lines.set(code, { code, name });
  }
  return [...lines.values()];
}

/** 路線の駅の一覧 → [{ code: '路線/駅', line, station, name }]（code は検索に使う「路線コード/駅コード」） */
export function parsePitatStations(html, line, pref = '13') {
  const stations = new Map();
  const re = new RegExp(`href="${RESIDENTIAL}/${pref}/${line}/(\\d+)"[^>]*>([\\s\\S]*?)</a>`, 'g');
  for (const [, station, label] of html.matchAll(re)) {
    const name = clean(label).replace(/\s*\(\d+\)$/, '').replace(/駅$/, '');
    if (!stations.has(station) && name) stations.set(station, { code: `${line}/${station}`, line, station, name });
  }
  return [...stations.values()];
}

/** 「東急目黒線 「不動前駅」 徒歩6分」「JR山手線 「目黒駅」 バス18分 「バス停から」 徒歩6分」→ { line, station, walk } */
export function parsePitatAccess(raw) {
  const m = toHalf(raw ?? '').trim().match(/^(.+?)\s*「(.+?)駅」\s*(.*)$/);
  if (!m) return null;
  const bus = m[3].match(/バス[^0-9]*?(\d+)\s*分/);
  const walk = m[3].match(/徒歩\s*(\d+)\s*分/g)?.pop()?.match(/(\d+)/);
  if (!bus && !walk) return null;
  const minutes = (bus ? Number(bus[1]) : 0) + (walk ? Number(walk[1]) : 0);
  return bus ? { line: m[1], station: m[2], walk: minutes, bus: true } : { line: m[1], station: m[2], walk: minutes };
}

const TYPES = { マンション: 'mansion', アパート: 'apartment' };

/** 部屋の欄の画像の一覧（埋め込みの JSON）→ { plan, image } */
function roomImages(item) {
  const raw = (item.match(/<input type="hidden" class="modal-image-url" value="([^"]*)"/) ?? [])[1];
  if (!raw) return { plan: null, image: null };
  try {
    const list = JSON.parse(decode(raw)).thumbImageInfoList ?? [];
    const plan = list.find((x) => /間取/.test(x.imageTitle ?? ''));
    const room = list.find((x) => /リビング|居室|室内|洋室|和室/.test(x.imageTitle ?? ''));
    return { plan: https(plan?.imageUrl) ?? null, image: https(room?.imageUrl) ?? null };
  } catch {
    return { plan: null, image: null };
  }
}

/**
 * 検索結果のページ → { rooms, buildings, total, more }。
 * total は該当する建物の数（ページの見出しの「（N 棟）」）、more は次のページがあるか（page と 1 ページの建物数から計算）。
 */
export function parsePitatList(raw, now = new Date(), { page = 1, perPage = 50 } = {}) {
  // タグの中に改行が入ることがあるので、空白をそろえてから読む
  const html = raw.replace(/\s+/g, ' ');
  const blocks = html.split(/data-result-item-wrap>/).slice(1);
  const rooms = [];
  for (const block of blocks) {
    const kind = clean((block.match(/<div class="result-list__type">([\s\S]*?)<\/div>/) ?? [])[1] ?? '');
    const name = toHalf(clean((block.match(/<h2 class="result-list__ttl">([\s\S]*?)<\/h2>/) ?? [])[1] ?? ''));
    const info = (alt) => clean((block.match(new RegExp(`alt="${alt}"[^>]*>\\s*</span>([\\s\\S]*?)</li>`)) ?? [])[1] ?? '');
    const address = normalizeAddress(info('住所'));
    const access = info('交通').split(' / ').map(parsePitatAccess).filter(Boolean);
    const built = info('インフォメーション');
    const exterior = https((block.match(/<div class="result-list__img-area">\s*<span style="[^"]*url\(([^)]+)\)/) ?? [])[1]);
    if (!name || !address || !access.length) continue;
    for (const item of block.split(/data-result-item >/).slice(1)) {
      const code = (item.match(/name="requestInfo\.uniqCh\[([0-9A-Za-z_]+)\]"/) ?? [])[1];
      const floorText = clean((item.match(/<div class="prpty-items__height-area">([\s\S]*?)<\/div>\s*<\/div>/) ?? [])[1] ?? '');
      const rent = parseMoney(clean((item.match(/<div class="main">([\s\S]*?)<\/div>/) ?? [])[1] ?? ''));
      const fee = parseMoney(clean((item.match(/<div class="sub">([\s\S]*?)<\/div>/) ?? [])[1] ?? '').replace(/共益費/, ''));
      const dk = Object.fromEntries(
        [...item.matchAll(/<span class="square">(.)<\/span>\s*<span class="num">([\s\S]*?)<\/span>\s*<\/div>/g)].map(([, k, v]) => [k, parseMoney(clean(v))]),
      );
      const [layoutLabel = '', areaText = ''] = toHalf(clean((item.match(/<div class="prpty-items__layout-info">([\s\S]*?)<\/div>/) ?? [])[1] ?? '')).split('/');
      const area = parseFloat(areaText);
      if (!code || !rent || !area || !layoutLabel) continue;
      const images = roomImages(item);
      const type = TYPES[kind] ?? 'house';
      rooms.push({
        id: `p${code}`,
        url: `${ORIGIN}/rentDetail/${code}.html`,
        name,
        address,
        access,
        age: ageFromBuilt(built, now) ?? 0,
        // 一戸建ての「3階建て」は階ではない
        floor: type === 'house' && /階建/.test(floorText) ? 1 : parseFloor(floorText),
        floorsHint: parseFloors(floorText),
        rent,
        fee,
        deposit: dk['敷'] ?? 0,
        keyMoney: dk['礼'] ?? 0,
        layout: normalizeLayout(layoutLabel),
        layoutLabel: layoutLabel.trim(),
        area,
        type,
        plan: images.plan,
        image: images.image ?? exterior,
      });
    }
  }
  const total = Number((text(html).match(/物件リスト表示\s*[\d,]+\s*件\s*\(\s*([\d,]+)\s*棟\s*\)/) ?? [])[1]?.replace(/,/g, '') ?? 0);
  return { rooms, buildings: blocks.length, total, more: page * perPage < total };
}

/** 詳細ページの表（見出し → 値） */
function detailTable(html) {
  const map = new Map();
  const body = html.replace(/\s+/g, ' ').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '');
  for (const [, , th, , td] of body.matchAll(/<(th|dt)[^>]*>([\s\S]*?)<\/\1>\s*<(td|dd)[^>]*>([\s\S]*?)<\/\3>/g)) {
    const key = clean(th);
    if (!map.has(key)) map.set(key, clean(td));
  }
  return map;
}

/** 設備の欄の見出し */
const EQUIPMENT_ROWS = ['建物・立地', '通信', 'セキュリティ', '部屋設備', '冷暖房', 'キッチン', 'バス・トイレ', '特徴'];

/** 詳細ページ → 検索結果に無い項目。部屋のデータが無ければ（募集終了など）null。 */
export function parsePitatDetail(html) {
  const t = detailTable(html);
  if (!t.has('部屋種別') && !t.has('管理コード')) return null;
  const equipment = toHalf(EQUIPMENT_ROWS.map((k) => t.get(k) ?? '').join('、'));
  const direction = toHalf(t.get('向き') ?? '').replace(/[^東西南北]/g, '');
  const features = new Set(featuresFromText(equipment));
  if (direction.includes('南')) features.add('south');
  if (/^(?:有|あり)/.test(t.get('駐車場') ?? '')) features.add('park');
  const moveIn = (t.get('入居可能日') ?? '').replace(/空室状況について質問する/, '').trim();
  return {
    floors: parseFloors(t.get('階数') ?? t.get('所在階') ?? ''),
    structure: toHalf(t.get('建物構造') ?? '').replace(/^-$/, '') || null,
    direction: direction || null,
    twoOk: /二人入居(?:不可|NG)|単身者?(?:限定|専用)/.test(equipment) ? false : /二人入居(?:可|相談)/.test(equipment) ? true : null,
    moveIn: moveIn && moveIn !== '-' ? moveIn.replace(/\s+/g, '') : null,
    features: [...features],
  };
}
