// ヘーベルメゾン（旭化成不動産レジデンス）の検索結果・物件詳細のページから、必要な項目だけを取り出す。
// 検索結果は建物ごとのまとまりで、建物の欄に所在地・交通・築年月・設備、部屋の表に賃料・敷礼・階・間取り・面積が載る。
// 種類・構造・向き・階建て・設備の全体は載っていないので、それらは詳細ページから読む。
import { ageFromBuilt, normalizeAddress } from '../droom/parse.mjs';
import { featuresFromText } from '../eheya/parse.mjs';
import { normalizeLayout, parseFloor, parseFloors, text, toHalf } from '../suumo/parse.mjs';

export const ORIGIN = 'https://www.afr-web.co.jp';

const clean = (html) => text(html.replace(/<br\s*\/?>/gi, ' ')).replace(/\s+/g, ' ').trim();

/** 「ＪＲ山手線 目黒駅 歩5分」「○○線 ○○駅 バス10分 ○○停 歩3分」→ { line, station, walk }（バス便は合計して bus: true） */
export function parseHebelAccess(raw) {
  const m = toHalf(raw ?? '').trim().match(/^(.+?)\s+(\S+?)駅\s*(.*)$/);
  if (!m) return null;
  const bus = m[3].match(/バス\s*(\d+)\s*分/);
  const walk = m[3].match(/(?:徒)?歩\s*(\d+)\s*分/);
  if (!bus && !walk) return null;
  const minutes = (bus ? Number(bus[1]) : 0) + (walk ? Number(walk[1]) : 0);
  return bus ? { line: m[1], station: m[2], walk: minutes, bus: true } : { line: m[1], station: m[2], walk: minutes };
}

/** 「1ヶ月」「0.5ヶ月」「10万円」「なし」「-」→ 円 */
export function hebelMoney(raw, rent) {
  const t = toHalf(raw ?? '').replace(/,/g, '');
  const months = t.match(/([\d.]+)\s*[ヶケか]月/);
  if (months) return Math.round(parseFloat(months[1]) * rent);
  const man = t.match(/([\d.]+)\s*万円/);
  if (man) return Math.round(parseFloat(man[1]) * 10000);
  const yen = t.match(/(\d+)\s*円/);
  return yen ? Number(yen[1]) : 0;
}

/** 建物名の頭に付く「【わんにゃん】」などの見出しを外す */
const buildingName = (raw) => toHalf(raw).replace(/^(?:【[^】]*】\s*)+/, '').trim();

const imageSrc = (html) => {
  const m = html.match(/<img[^>]*\ssrc=(?:"([^"]+)"|([^\s>]+))/);
  const src = m ? (m[1] ?? m[2]) : null;
  return src && /^https?:\/\//.test(src) ? src : null;
};

/**
 * 検索結果のページ → { rooms, buildings, more }。
 * rooms には種類・構造・向き・階建て・二人入居の可否を含めない（詳細ページから読む）。more は次のページがあるか。
 */
export function parseHebelList(html, now = new Date()) {
  const blocks = html.split(/<div class="property-detail_head">/).slice(1);
  const rooms = [];
  for (const block of blocks) {
    const name = buildingName(clean((block.match(/<p class="property-detail_heading">([\s\S]*?)<\/p>/) ?? [])[1] ?? ''));
    const address = normalizeAddress(clean((block.match(/<p class="property-detail_media-address">([\s\S]*?)<\/p>/) ?? [])[1] ?? ''));
    const exterior = imageSrc((block.match(/<div class="property-detail_media-thum">([\s\S]*?)<\/div>/) ?? [])[1] ?? '');
    let access = [];
    let age = null;
    for (const [, dt, dd] of block.matchAll(/<dt class="property-detail_media-dt[^"]*">([\s\S]*?)<\/dt>\s*<dd class="property-detail_media-dd">([\s\S]*?)<\/dd>/g)) {
      const label = clean(dt);
      const value = clean(dd);
      if (/駅近|交通/.test(label)) access = value.split('/').map(parseHebelAccess).filter(Boolean);
      else if (/新築|築/.test(label)) age = ageFromBuilt(value, now);
    }
    const buildingFeatures = [...block.matchAll(/<li class="property-detail_media-item">([\s\S]*?)<\/li>/g)].map((m) => clean(m[1]));
    if (!name || !address || !access.length) continue;
    for (const row of block.split(/<tr class="property-detail_table-body-inner">/).slice(1)) {
      const code = (row.match(/data-value="(B\d+)"/) ?? [])[1];
      const rent = Math.round(parseFloat(toHalf((row.match(/<p class="property-detail_table-price">\s*<em>([\d.]+)<\/em>\s*万円/) ?? [])[1] ?? '0')) * 10000);
      const prices = [...row.matchAll(/<p class="property-detail_table-price">([\s\S]*?)<\/p>/g)].map((m) => clean(m[1]));
      const fee = hebelMoney((prices[1] ?? '').replace(/[（）]|共益費：/g, ''), rent);
      const [deposit = '', keyMoney = ''] = [...row.matchAll(/<span class="property-detail_table-deposit-text">([\s\S]*?)<\/span>/g)].map((m) => clean(m[1]));
      const [floorText = '', layoutLabel = '', areaText = ''] = [...row.matchAll(/<span class="property-detail_table-floor-text">([\s\S]*?)<\/span>/g)].map((m) => toHalf(clean(m[1])));
      const area = parseFloat(areaText);
      const moveIn = clean((row.match(/<td class="property-detail_table-day">([\s\S]*?)<\/td>/) ?? [])[1] ?? '').replace(/\s+/g, '');
      const roomFeatures = [...row.matchAll(/<span class="property-detail_table-feature-text">([\s\S]*?)<\/span>/g)].map((m) => clean(m[1]));
      if (!code || !rent || !area || !layoutLabel) continue;
      rooms.push({
        id: `b${code.slice(1)}`,
        url: `${ORIGIN}/hebel-rooms/search/detail/?clientcorp_room_cd=${code}`,
        name,
        room: clean((row.match(/<p class="property-detail_table-num">([\s\S]*?)<\/p>/) ?? [])[1] ?? '').replace(/号室$/, ''),
        address,
        access,
        age: age ?? 0,
        floor: parseFloor(floorText),
        rent,
        fee,
        deposit: hebelMoney(deposit, rent),
        keyMoney: hebelMoney(keyMoney, rent),
        layout: normalizeLayout(layoutLabel),
        layoutLabel,
        area,
        isNow: /即入居/.test(moveIn) || roomFeatures.includes('即入居'),
        moveIn: /^\d{4}年/.test(moveIn) ? moveIn : null,
        features: featuresFromText([...buildingFeatures, ...roomFeatures].join('、')),
        plan: imageSrc((row.match(/<div class="property-detail_table-thum">([\s\S]*?)<\/a>/) ?? [])[1] ?? ''),
        image: exterior,
      });
    }
  }
  return { rooms, buildings: blocks.length, more: /class="pager-next"/.test(html) };
}

/** 詳細ページの表（見出し → 値）。同じ見出しが複数あれば後のもの（前のほうは検索条件の欄） */
function detailTable(html) {
  const map = new Map();
  for (const [, , th, , td] of html.matchAll(/<(th|dt)[^>]*>([\s\S]*?)<\/\1>\s*<(td|dd)[^>]*>([\s\S]*?)<\/\3>/g)) {
    map.set(clean(th), clean(td.replace(/<br\s*\/?>/gi, '、')));
  }
  return map;
}

const TYPES = { マンション: 'mansion', アパート: 'apartment' };

/** 詳細ページ → 検索結果に無い項目。部屋のデータが無ければ（募集終了など）null。 */
export function parseHebelDetail(html) {
  const t = detailTable(html);
  if (!t.has('物件種別') && !t.has('建物番号')) return null;
  const kind = t.get('物件種別') ?? '';
  const conditions = toHalf(t.get('入居条件') ?? '');
  const equipment = toHalf(t.get('設備') ?? '');
  const direction = toHalf(t.get('向き') ?? '').replace(/[^東西南北]/g, '');
  const features = new Set(featuresFromText(`${equipment}、${conditions}`));
  if (direction.includes('南')) features.add('south');
  if (/有/.test(t.get('駐車場') ?? '')) features.add('park');
  return {
    type: TYPES[kind] ?? (kind ? 'house' : 'apartment'),
    floors: parseFloors(t.get('階数・総戸数') ?? ''),
    structure: toHalf(t.get('構造') ?? '').replace(/^-$/, '') || null,
    direction: direction || null,
    twoOk: /二人入居(?:不可|NG)|単身者?限定/.test(conditions) ? false : /二人入居(?:可|相談)/.test(conditions) ? true : null,
    moveIn: t.get('入居時期') || null,
    features: [...features],
  };
}
