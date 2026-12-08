// 三井のリハウスの賃貸（区ごとの一覧・物件詳細）のページから、必要な項目だけを取り出す。
// どのページにも、表示に使うデータが <script id="__NUXT_DATA__"> に埋め込まれている（Nuxt の形式。値の参照を番号で持つ配列）。
// 一覧には建物ごとに所在地・交通（1 つ）・築年月・種類、部屋ごとに賃料・管理費・敷礼・階・間取り・面積・向き・間取り図が載る。
// 交通のすべて・階建て・構造・設備・二人入居の可否は詳細ページから読む（設備は画面に出ている一覧の文から）。
import { ageFromBuilt, normalizeAddress } from '../droom/parse.mjs';
import { featuresFromText } from '../eheya/parse.mjs';
import { normalizeLayout, parseFloor, parseMoney, text, toHalf } from '../suumo/parse.mjs';

export const ORIGIN = 'https://www.rehouse.co.jp';

/** __NUXT_DATA__ の配列を、元のオブジェクトに戻す */
export function unflatten(arr) {
  const cache = new Map();
  const get = (i) => {
    if (typeof i !== 'number' || i < 0) return undefined;
    if (cache.has(i)) return cache.get(i);
    const v = arr[i];
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) {
      if (typeof v[0] === 'string') {
        // Vue のリアクティブな値などの包み。中身だけを取り出す
        if (['Reactive', 'ShallowReactive', 'Ref', 'ShallowRef'].includes(v[0])) return get(v[1]);
        if (v[0] === 'Date') return v[1];
        if (v[0] === 'Set') return v.slice(1).map(get);
        return undefined;
      }
      const out = [];
      cache.set(i, out);
      for (const j of v) out.push(get(j));
      return out;
    }
    const o = {};
    cache.set(i, o);
    for (const [k, j] of Object.entries(v)) o[k] = get(j);
    return o;
  };
  return get(0);
}

/** ページに埋め込まれたデータ。無ければ例外（ページの作りが変わった、エラーページだった、など） */
export function nuxtData(html) {
  const m = html.match(/<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('ページに埋め込まれたデータがありません（ページの作りが変わった可能性があります）。');
  return unflatten(JSON.parse(m[1]));
}

/** データの中から、test に合う最初のオブジェクトを探す */
function findObject(root, test, seen = new Set()) {
  if (!root || typeof root !== 'object' || seen.has(root)) return null;
  seen.add(root);
  if (!Array.isArray(root) && test(root)) return root;
  for (const v of Object.values(root)) {
    const hit = findObject(v, test, seen);
    if (hit) return hit;
  }
  return null;
}

/**
 * 市区町村の一覧 → [{ code, name, count }]。
 * 区の一覧ページには埋め込みデータ（cityList）として、市区町村を選ぶページにはリンク（「千代田区13」）として載っている。
 */
export function parseRehouseCities(html) {
  const holder = findObject(nuxtData(html), (o) => Array.isArray(o.cityList));
  if (holder) return holder.cityList.filter((c) => c?.code && c?.name).map((c) => ({ code: String(c.code), name: c.name, count: c.propertyCount ?? 0 }));
  const cities = new Map();
  for (const [, code, label] of html.matchAll(/<a[^>]*href="\/rent\/area\/prefecture\/\d+\/city\/(\d+)\/"[^>]*>([\s\S]*?)<\/a>/g)) {
    const m = text(label).replace(/\s+/g, '').match(/^(.+?[区市町村])(\d+)?$/);
    if (m && !cities.has(code)) cities.set(code, { code, name: m[1], count: Number(m[2] ?? 0) });
  }
  return [...cities.values()];
}

/** 「東急目黒線 不動前駅 徒歩6分」「○○線 ○○駅 バス10分 ○○ 徒歩3分」→ { line, station, walk }（バス便は合計して bus: true） */
export function parseRehouseAccess(raw) {
  const m = toHalf(raw ?? '').trim().match(/^(.+?)\s+(\S+?)駅\s*(.*)$/);
  if (!m) return null;
  const bus = m[3].match(/バス\s*(\d+)\s*分/);
  const walk = m[3].match(/徒歩\s*(\d+)\s*分/g)?.pop()?.match(/(\d+)/);
  if (!bus && !walk) return null;
  const minutes = (bus ? Number(bus[1]) : 0) + (walk ? Number(walk[1]) : 0);
  return bus ? { line: m[1], station: m[2], walk: minutes, bus: true } : { line: m[1], station: m[2], walk: minutes };
}

/** 「1ヶ月」「1.5ヶ月」「10万円」「-」→ 円 */
function months(raw, rent) {
  const t = toHalf(raw ?? '').trim();
  const m = t.match(/([\d.]+)\s*[ヶケか]月/);
  if (m) return Math.round(parseFloat(m[1]) * rent);
  return parseMoney(t);
}

const https = (url) => (url ? (url.startsWith('//') ? `https:${url}` : url) : null);

const typeOf = (tags) => {
  const t = tags.join(' ');
  if (/アパート/.test(t)) return 'apartment';
  if (/一戸建|戸建|テラス/.test(t)) return 'house';
  return 'mansion';
};

/**
 * 区の一覧のページ → { rooms, total, lastPage }。
 * rooms には階建て・構造・設備・二人入居の可否を含めない（詳細ページから読む）。
 */
export function parseRehouseList(html, now = new Date()) {
  const props = findObject(nuxtData(html), (o) => o.propertyIndexLeaseCardPropsList && o.propertyIndexLeaseHeaderProps);
  if (!props) throw new Error('一覧を読み取れませんでした（ページの作りが変わった可能性があります）。');
  const rooms = [];
  for (const page of props.propertyIndexLeaseCardPropsList.leasePropertyPages ?? []) {
    for (const b of page?.leaseProperties ?? []) {
      const [place = '', accessText = '', built = ''] = b.buildingInfos ?? [];
      const address = normalizeAddress(/^東京都/.test(place) ? place : `東京都${place}`);
      const access = parseRehouseAccess(accessText);
      const type = typeOf((b.tags ?? []).map((t) => t?.content ?? ''));
      const name = toHalf(b.buildingName ?? '').trim();
      if (!name || !access || !place) continue;
      for (const p of b.properties ?? []) {
        if (!p?.propertyCode || p.isDeleted) continue;
        const rent = Math.round(Number(p.rent) * 10000);
        const [floorText = '', layoutLabel = '', areaText = '', directionText = ''] = toHalf(p.otherPropertyInfo ?? '').split('/').map((s) => s.trim());
        const area = parseFloat(areaText);
        if (!rent || !area || !layoutLabel) continue;
        const [deposit, keyMoney, guarantee] = (p.initialCost ?? '').split('/');
        const planImage = /間取|平面|Floor ?plan/i.test(p.propertyImage?.altTitle ?? '') ? https(p.propertyImage?.url) : null;
        rooms.push({
          id: `r${p.propertyCode}`,
          url: `${ORIGIN}/rent/bkdetail/${p.propertyCode}/`,
          name,
          address,
          access: [access],
          age: ageFromBuilt(built, now) ?? 0,
          floor: parseFloor(floorText),
          rent,
          fee: parseMoney(p.managementFee ?? ''),
          // 保証金しか無い部屋は、保証金を敷金として扱う
          deposit: months(deposit, rent) || months(guarantee, rent),
          keyMoney: months(keyMoney, rent),
          layout: normalizeLayout(layoutLabel),
          layoutLabel,
          area,
          type,
          direction: directionText.replace(/向き$/, '').replace(/[^東西南北]/g, '') || null,
          plan: planImage,
          image: https(b.propertyImage?.url) ?? (planImage ? null : https(p.propertyImage?.url)),
        });
      }
    }
  }
  const pagination = props.propertyIndexLeasePaginationProps ?? {};
  return { rooms, total: props.propertyIndexLeaseHeaderProps?.totalCount ?? rooms.length, lastPage: Number(pagination.lastPageNumber ?? 1) || 1 };
}

const DIRECTIONS = { N: '北', S: '南', E: '東', W: '西' };

/** 詳細ページ → 一覧に無い項目。募集が終わっていてデータが無ければ null。 */
export function parseRehouseDetail(html) {
  const holder = findObject(nuxtData(html), (o) => o.leasePropertyData && typeof o.leasePropertyData === 'object');
  const d = holder?.leasePropertyData;
  if (!d?.propertyCode || d.deletedFlag) return null;
  // 画面の「物件情報」の表と、設備の一覧
  const body = html.replace(/<script[\s\S]*?<\/script>/g, '');
  const table = new Map(
    [...body.matchAll(/<td class="table-header[^"]*"[^>]*>([\s\S]*?)<\/td>\s*<td class="table-data[^"]*"[^>]*>([\s\S]*?)<\/td>/g)].map(([, k, v]) => [text(k), text(v)]),
  );
  const equipment = [...body.matchAll(/<section class="property-detail-lease-recommend-point"[\s\S]*?<\/section>/g)]
    .flatMap(([section]) => [...section.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map(([, li]) => text(li)))
    .join('、');
  const features = new Set(featuresFromText(equipment));
  const direction = toHalf(table.get('向き') ?? '').replace(/[^東西南北]/g, '') || [...String(d.balconyDirection ?? '')].map((c) => DIRECTIONS[c] ?? '').join('') || null;
  if (direction?.includes('南')) features.add('south');
  if (/^空有|^有/.test(table.get('駐車場') ?? '')) features.add('park');
  const access = (d.transportations ?? [])
    .map((t) => {
      const line = t.railway?.name;
      const station = t.station?.name?.replace(/駅$/, '');
      if (!line || !station) return null;
      if (t.busRidingMinutes != null) return { line, station, walk: Number(t.busRidingMinutes) + Number(t.busAccessMinutes ?? t.accessMinutes ?? 0), bus: true };
      return typeof t.accessMinutes === 'number' ? { line, station, walk: t.accessMinutes } : null;
    })
    .filter(Boolean)
    .sort((a, b) => Number(Boolean(a.bus)) - Number(Boolean(b.bus)) || a.walk - b.walk);
  const moveIn = table.get('入居可能時期') || null;
  if (/即/.test(moveIn ?? '')) features.add('now');
  return {
    access,
    floors: typeof d.story === 'number' ? d.story : null,
    structure: table.get('建物構造') || null,
    direction,
    twoOk: /二人入居(?:不可|NG)|単身者?(?:限定|専用)/.test(equipment) ? false : /二人入居(?:可|相談)/.test(equipment) ? true : null,
    moveIn,
    features: [...features],
  };
}
