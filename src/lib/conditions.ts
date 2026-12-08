// 検索条件: 型・既定値・URL との相互変換・絞り込み・並び替え。
// 条件はすべて URL のクエリに載るので、URL を送るだけで同じ検索結果を共有できる。
import { dataset } from '../data/dataset';
import { COST_FEATURES, FEATURE_LABEL, SOURCE_LABEL, type BuildingType, type Layout, type Property, type Source } from '../data/properties';
import { canonicalStation, isStation } from '../data/stations';
import { travelTimesFrom } from '../data/transit';
import { officeMinutes } from './office';

export type SortKey = 'rec' | 'cheap' | 'pricey' | 'wide' | 'newer' | 'near' | 'office' | 'fresh' | 'commute' | 'fair';
export type StructGroup = 'rc' | 'steel' | 'wood';
export type Who = 'A' | 'B';

export interface Commute {
  station: string;
  /** 所要時間の上限（分）。null は上限なし（表示のみ） */
  max: number | null;
}

export interface Conditions {
  areas: string[];
  stations: string[];
  /** 万円 */
  rentMin: number | null;
  rentMax: number | null;
  /** 管理費・共益費込みで賃料を判定する */
  inclFee: boolean;
  layouts: string[];
  walk: number | null;
  areaMin: number | null;
  areaMax: number | null;
  /** 築年数の上限。0 は新築 */
  age: number | null;
  types: BuildingType[];
  structures: StructGroup[];
  /** 二人入居不可の物件を除く（既定 ON）。可否がまだ分からない物件は残す */
  twoOnly: boolean;
  features: string[];
  /** 掲載元。空ならすべて */
  sources: Source[];
  /** SUUMO に載っていない部屋（D-ROOM・いい部屋ネットなどにしか無い部屋）だけにする */
  offSuumo: boolean;
  newDays: number | null;
  commuteA: Commute | null;
  commuteB: Commute | null;
  sort: SortKey;
}

export const DEFAULTS: Conditions = {
  areas: [],
  stations: [],
  rentMin: null,
  rentMax: null,
  inclFee: false,
  layouts: [],
  walk: null,
  areaMin: null,
  areaMax: null,
  age: null,
  types: [],
  structures: [],
  twoOnly: true,
  features: [],
  sources: [],
  offSuumo: false,
  newDays: null,
  commuteA: null,
  commuteB: null,
  sort: 'rec',
};

// ---- 選択肢 ----

export const LAYOUT_OPTIONS: { id: string; label: string; match: Layout[] }[] = [
  { id: '1r', label: 'ワンルーム', match: ['1R'] },
  { id: '1k', label: '1K', match: ['1K'] },
  { id: '1dk', label: '1DK', match: ['1DK'] },
  { id: '1ldk', label: '1LDK', match: ['1LDK'] },
  { id: '2k', label: '2K', match: ['2K'] },
  { id: '2dk', label: '2DK', match: ['2DK'] },
  { id: '2ldk', label: '2LDK', match: ['2LDK'] },
  { id: '3k', label: '3K', match: ['3K'] },
  { id: '3dk', label: '3DK', match: ['3DK'] },
  { id: '3ldk', label: '3LDK', match: ['3LDK'] },
  { id: '4k', label: '4K以上', match: ['4LDK'] },
];

export const RENT_STEPS = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 22, 24, 26, 28, 30, 35, 40, 50];
export const AREA_STEPS = [20, 25, 30, 35, 40, 45, 50, 55, 60, 70, 80, 90, 100];
export const WALK_STEPS = [1, 3, 5, 7, 10, 15, 20];
export const AGE_STEPS = [0, 3, 5, 10, 15, 20, 25, 30];
export const NEW_STEPS = [1, 3, 7];
export const COMMUTE_STEPS = [15, 20, 30, 40, 50, 60];

export const TYPE_OPTIONS: { id: BuildingType; code: string; label: string }[] = [
  { id: 'mansion', code: 'm', label: 'マンション' },
  { id: 'apartment', code: 'a', label: 'アパート' },
  { id: 'house', code: 'h', label: '一戸建て' },
];

export const STRUCT_OPTIONS: { id: StructGroup; label: string }[] = [
  { id: 'rc', label: '鉄筋系' },
  { id: 'steel', label: '鉄骨系' },
  { id: 'wood', label: '木造' },
];

/**
 * 物件の構造の表記を、絞り込みの 3 つの区分に分ける。どれでもなければ（ブロック造など）'other'、分からなければ null。
 * 表記はサイトによって違う（鉄筋コン・鉄骨鉄筋コンクリート造・RC・軽量鉄骨造 など）。
 * 「鉄骨鉄筋」は鉄筋系なので、鉄筋を先に見る。気泡コン（ALC）は、SUUMO の区分に合わせて鉄骨系にする。
 */
export function structGroup(structure: string | null): StructGroup | 'other' | null {
  if (!structure) return null;
  if (structure.includes('木')) return 'wood';
  if (/鉄筋|RC/i.test(structure)) return 'rc';
  if (/鉄骨|気泡|ALC/i.test(structure)) return 'steel';
  return 'other';
}

/** 選べる掲載元（画面に出す順） */
export const SOURCE_OPTIONS = Object.keys(SOURCE_LABEL) as Source[];

/**
 * SUUMO にも載っている部屋か。SUUMO の掲載そのものか、SUUMO の同じ部屋をまとめた物件（also に入っている）。
 * also の無い古いデータでは、まとめられた側の ID（別名）から推し量る。別名は SUUMO の掲載が消えたあとも残るので、
 * そのときは「以前 SUUMO に載っていた部屋」も SUUMO にある扱いになる。
 */
export function isOnSuumo(p: Property): boolean {
  if (p.source === 'suumo') return true;
  return p.also ? p.also.includes('suumo') : (p.aliases?.some((id) => id.startsWith('s')) ?? false);
}

const SORT_KEYS: SortKey[] = ['rec', 'cheap', 'pricey', 'wide', 'newer', 'near', 'office', 'fresh', 'commute', 'fair'];

export function sortOptions(c: Conditions): { id: SortKey; label: string }[] {
  const list: { id: SortKey; label: string }[] = [
    { id: 'rec', label: 'おすすめ順' },
    { id: 'cheap', label: '賃料が安い順' },
    { id: 'pricey', label: '賃料が高い順' },
    { id: 'wide', label: '面積が広い順' },
    { id: 'newer', label: '築年数が新しい順' },
    { id: 'near', label: '駅から近い順' },
    { id: 'office', label: '会社まで近い順' },
    { id: 'fresh', label: '新着順' },
  ];
  if (c.commuteA || c.commuteB) list.push({ id: 'commute', label: '通勤時間が短い順' });
  if (c.commuteA && c.commuteB) list.push({ id: 'fair', label: '通勤時間の差が小さい順' });
  return list;
}

// ---- 表示用 ----

/** 円 → 「14.8」のような万円表記 */
export function man(yen: number): string {
  return String(Math.round(yen / 1000) / 10);
}

export function yen(n: number): string {
  return n === 0 ? 'なし' : `${n.toLocaleString('ja-JP')}円`;
}

export function ageLabel(age: number): string {
  return age === 0 ? '新築' : `築${age}年`;
}

/** 敷金・礼金（円）→「14.8万円」「なし」 */
export function depositLabel(amount: number): string {
  return amount === 0 ? 'なし' : `${man(amount)}万円`;
}

export function floorLabel(p: Property): string {
  if (p.type === 'house') return `${p.floors}階建`;
  if (p.floor === null) return '階数不明';
  return p.floor < 0 ? `地下${-p.floor}階` : `${p.floor}階`;
}

export function accessLabel(a: Property['access'][number]): string {
  return a.bus ? `バス＋徒歩${a.walk}分` : `徒歩${a.walk}分`;
}

// ---- 検索 ----

export interface Hit {
  p: Property;
  /** A さん・B さんの通勤先までの所要時間（分）。通勤先が未設定なら null */
  a: number | null;
  b: number | null;
}

/** 物件から駅までの所要時間（徒歩＋電車）。最寄り駅が複数あれば短い方。 */
export function commuteMinutes(p: Property, station: string): number {
  const times = travelTimesFrom(station);
  let best = Infinity;
  for (const acc of p.access) {
    // 物件データの駅名は表記がゆれるので、路線網の駅名に直してから引く
    const t = times.get(canonicalStation(acc.station) ?? '');
    if (t !== undefined && t + acc.walk < best) best = t + acc.walk;
  }
  return best;
}

export function annotate(p: Property, c: Conditions): Hit {
  return {
    p,
    a: c.commuteA ? commuteMinutes(p, c.commuteA.station) : null,
    b: c.commuteB ? commuteMinutes(p, c.commuteB.station) : null,
  };
}

function matches(h: Hit, c: Conditions, layoutSet: Set<Layout> | null, structSet: Set<string | null> | null): boolean {
  const p = h.p;
  if (c.twoOnly && p.twoOk === false) return false;

  if (c.areas.length || c.stations.length) {
    const inArea = c.areas.includes(p.ward);
    const inStation = p.access.some((a) => c.stations.includes(a.station));
    if (!inArea && !inStation) return false;
  }

  const price = c.inclFee ? p.rent + p.fee : p.rent;
  if (c.rentMin !== null && price < c.rentMin * 10000) return false;
  if (c.rentMax !== null && price > c.rentMax * 10000) return false;

  if (layoutSet && !layoutSet.has(p.layout)) return false;
  if (c.walk !== null && p.access[0].walk > c.walk) return false;
  if (c.areaMin !== null && p.area < c.areaMin) return false;
  if (c.areaMax !== null && p.area > c.areaMax) return false;
  if (c.age !== null && p.age > c.age) return false;
  if (c.types.length && !c.types.includes(p.type)) return false;
  if (structSet && !structSet.has(structGroup(p.structure))) return false;
  if (c.newDays !== null && (p.daysAgo === null || p.daysAgo >= c.newDays)) return false;
  for (const f of c.features) if (!p.features.includes(f)) return false;
  if (c.sources.length && !c.sources.includes(p.source)) return false;
  if (c.offSuumo && isOnSuumo(p)) return false;

  if (c.commuteA?.max != null && (h.a ?? Infinity) > c.commuteA.max) return false;
  if (c.commuteB?.max != null && (h.b ?? Infinity) > c.commuteB.max) return false;
  return true;
}

function recommendScore(h: Hit): number {
  const p = h.p;
  let s = p.score;
  if (p.twoOk) s += 0.5;
  if (p.layout.endsWith('LDK')) s += 0.15;
  s -= (p.daysAgo ?? 30) / 200;
  const commute = (h.a ?? 0) + (h.b ?? 0);
  s -= commute / 60;
  if (h.a !== null && h.b !== null) s -= Math.abs(h.a - h.b) / 120;
  return s;
}

const totalCommute = (h: Hit) => (h.a ?? 0) + (h.b ?? 0);

export function sortHits(hits: Hit[], sort: SortKey): Hit[] {
  // 並び替えの基準値は 1 件につき 1 回だけ計算する（物件が数万件あると、比較のたびに計算するのは重い）
  const by = (f: (h: Hit) => number) =>
    hits
      .map((h) => ({ h, k: f(h) }))
      .sort((x, y) => x.k - y.k || x.h.p.rent - y.h.p.rent)
      .map((x) => x.h);
  switch (sort) {
    case 'cheap':
      return by((h) => h.p.rent + h.p.fee);
    case 'pricey':
      return by((h) => -(h.p.rent + h.p.fee));
    case 'wide':
      return by((h) => -h.p.area);
    case 'newer':
      return by((h) => h.p.age);
    case 'near':
      return by((h) => h.p.access[0].walk);
    case 'office':
      // 路線データに無い駅だけの物件（会社までの時間が分からない）は最後に回す
      return by((h) => officeMinutes(h.p) ?? 9999);
    case 'fresh':
      return by((h) => h.p.daysAgo ?? 9999);
    case 'commute':
      return by(totalCommute);
    case 'fair':
      return by((h) => (h.a !== null && h.b !== null ? Math.abs(h.a - h.b) * 1000 + totalCommute(h) : 0));
    default:
      return by((h) => -recommendScore(h));
  }
}

export function search(c: Conditions, list: Property[] = dataset().properties): Hit[] {
  const layoutSet = c.layouts.length
    ? new Set(LAYOUT_OPTIONS.filter((o) => c.layouts.includes(o.id)).flatMap((o) => o.match))
    : null;
  const structSet = c.structures.length ? new Set<string | null>(c.structures) : null;
  // 準備中のこだわり条件（まだ全物件について調べ終えていないもの）は、選ばれていても絞り込みには使わない
  const usable = dataset().caps.features;
  const effective = c.features.every((f) => usable.has(f)) ? c : { ...c, features: c.features.filter((f) => usable.has(f)) };
  const hits: Hit[] = [];
  for (const p of list) {
    const h = annotate(p, c);
    if (matches(h, effective, layoutSet, structSet)) hits.push(h);
  }
  return sortHits(hits, c.sort);
}

// ---- 費用 ----

export interface InitialCost {
  items: [label: string, amount: number][];
  total: number;
}

/** 契約時にかかる費用の目安 */
export function initialCost(p: Property): InitialCost {
  const items: [string, number][] = [
    ['敷金', p.deposit],
    ['礼金', p.keyMoney],
    ['仲介手数料（賃料1ヶ月＋税）', Math.round(p.rent * 1.1)],
    ['前家賃（1ヶ月分）', p.rent + p.fee],
    ['保証会社利用料（総賃料の50%）', Math.round(((p.rent + p.fee) * 0.5) / 100) * 100],
    ['火災保険料', 20000],
  ];
  return { items, total: items.reduce((s, [, v]) => s + v, 0) };
}

// ---- URL との相互変換 ----

const SEP = '.';
/** 複数の値を 1 つのクエリにまとめるときの区切り */
export const LIST_SEP = SEP;
const join = (xs: string[]) => xs.join(SEP);
const splitList = (s: string | null) => (s ? s.split(SEP).filter(Boolean) : []);

function num(s: string | null, allowed?: number[]): number | null {
  if (s === null || s === '') return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  if (allowed && !allowed.includes(n)) return null;
  return n;
}

function commuteToParam(c: Commute): string {
  return c.max === null ? c.station : `${c.station}~${c.max}`;
}

function commuteFromParam(s: string | null): Commute | null {
  if (!s) return null;
  const [station, max] = s.split('~');
  if (!isStation(station)) return null;
  return { station, max: num(max ?? null, COMMUTE_STEPS) };
}

/** toParams が使うクエリのキー */
export const CONDITION_KEYS = ['c1', 'c2', 'ar', 'st', 'rl', 'rh', 'fee', 'ly', 'wk', 'al', 'ah', 'age', 'bt', 'sc', 'two', 'f', 'src', 'ns', 'new', 'so'];
/** そのうち、複数の値を持つもの（エリア・駅・間取り・建物の種類・構造・こだわり条件・掲載元） */
export const LIST_KEYS = ['ar', 'st', 'ly', 'bt', 'sc', 'f', 'src'];

/** URL のクエリに検索条件が含まれているか（物件 ID や表示の切り替えだけなら false） */
export function hasConditionParams(q: URLSearchParams): boolean {
  return CONDITION_KEYS.some((k) => q.has(k));
}

export function toParams(c: Conditions): URLSearchParams {
  const q = new URLSearchParams();
  if (c.commuteA) q.set('c1', commuteToParam(c.commuteA));
  if (c.commuteB) q.set('c2', commuteToParam(c.commuteB));
  if (c.areas.length) q.set('ar', join(c.areas));
  if (c.stations.length) q.set('st', join(c.stations));
  if (c.rentMin !== null) q.set('rl', String(c.rentMin));
  if (c.rentMax !== null) q.set('rh', String(c.rentMax));
  if (c.inclFee) q.set('fee', '1');
  if (c.layouts.length) q.set('ly', join(c.layouts));
  if (c.walk !== null) q.set('wk', String(c.walk));
  if (c.areaMin !== null) q.set('al', String(c.areaMin));
  if (c.areaMax !== null) q.set('ah', String(c.areaMax));
  if (c.age !== null) q.set('age', String(c.age));
  if (c.types.length) q.set('bt', join(c.types.map((t) => TYPE_OPTIONS.find((o) => o.id === t)!.code)));
  if (c.structures.length) q.set('sc', join(c.structures));
  if (!c.twoOnly) q.set('two', '0');
  if (c.features.length) q.set('f', join(c.features));
  if (c.sources.length) q.set('src', join(c.sources));
  if (c.offSuumo) q.set('ns', '1');
  if (c.newDays !== null) q.set('new', String(c.newDays));
  if (c.sort !== 'rec') q.set('so', c.sort);
  return q;
}

export function fromParams(q: URLSearchParams): Conditions {
  const wards = new Set(dataset().wards.map((w) => w.name));
  const { caps } = dataset();
  const c: Conditions = {
    ...DEFAULTS,
    commuteA: commuteFromParam(q.get('c1')),
    commuteB: commuteFromParam(q.get('c2')),
    areas: splitList(q.get('ar')).filter((a) => wards.has(a)),
    stations: splitList(q.get('st')).filter(isStation),
    rentMin: num(q.get('rl'), RENT_STEPS),
    rentMax: num(q.get('rh'), RENT_STEPS),
    inclFee: q.get('fee') === '1',
    layouts: splitList(q.get('ly')).filter((l) => LAYOUT_OPTIONS.some((o) => o.id === l)),
    walk: num(q.get('wk'), WALK_STEPS),
    areaMin: num(q.get('al'), AREA_STEPS),
    areaMax: num(q.get('ah'), AREA_STEPS),
    age: num(q.get('age'), AGE_STEPS),
    types: splitList(q.get('bt')).flatMap((code) => TYPE_OPTIONS.filter((o) => o.code === code).map((o) => o.id)),
    structures: splitList(q.get('sc')).filter((s): s is StructGroup => STRUCT_OPTIONS.some((o) => o.id === s)),
    twoOnly: q.get('two') !== '0',
    // 選べるのは、絞り込みに使える条件と準備中の条件（調べる対象から外した条件は落とす）
    features: splitList(q.get('f')).filter((f) => caps.features.has(f) || caps.pending.has(f)),
    sources: SOURCE_OPTIONS.filter((s) => splitList(q.get('src')).includes(s)),
    offSuumo: q.get('ns') === '1',
    newDays: num(q.get('new'), NEW_STEPS),
  };
  const so = q.get('so') as SortKey | null;
  if (so && SORT_KEYS.includes(so)) c.sort = so;
  return normalize(c);
}

/** 下限 > 上限の入れ替えや、使えなくなった並び順の解除 */
export function normalize(c: Conditions): Conditions {
  const n = { ...c };
  if (n.rentMin !== null && n.rentMax !== null && n.rentMin > n.rentMax) [n.rentMin, n.rentMax] = [n.rentMax, n.rentMin];
  if (n.areaMin !== null && n.areaMax !== null && n.areaMin > n.areaMax) [n.areaMin, n.areaMax] = [n.areaMax, n.areaMin];
  if (!sortOptions(n).some((o) => o.id === n.sort)) n.sort = 'rec';
  return n;
}

// ---- 設定中の条件の一覧（チップ表示・個別解除用） ----

export interface Chip {
  key: string;
  label: string;
  /** 絞り込み画面で対応するセクションのID */
  section: string;
  remove: (c: Conditions) => Conditions;
}

export const WHO_LABEL: Record<Who, string> = { A: 'Aさん', B: 'Bさん' };

function range(lo: number | null, hi: number | null, unit: string): string {
  if (lo !== null && hi !== null) return `${lo}〜${hi}${unit}`;
  if (lo !== null) return `${lo}${unit}以上`;
  return `${hi}${unit}以下`;
}

export function chips(c: Conditions): Chip[] {
  const out: Chip[] = [];
  const commuteChip = (who: Who, v: Commute | null) => {
    if (!v) return;
    const key = who === 'A' ? 'commuteA' : 'commuteB';
    out.push({
      key,
      label: `${WHO_LABEL[who]} ${v.station}${v.max ? ` ${v.max}分以内` : ''}`,
      section: 'commute',
      remove: (x) => ({ ...x, [key]: null }),
    });
  };
  commuteChip('A', c.commuteA);
  commuteChip('B', c.commuteB);

  for (const a of c.areas) {
    out.push({ key: `ar-${a}`, label: a, section: 'location', remove: (x) => ({ ...x, areas: x.areas.filter((v) => v !== a) }) });
  }
  if (c.stations.length > 3) {
    out.push({ key: 'st', label: `${c.stations[0]}駅 ほか${c.stations.length - 1}駅`, section: 'location', remove: (x) => ({ ...x, stations: [] }) });
  } else {
    for (const s of c.stations) {
      out.push({ key: `st-${s}`, label: `${s}駅`, section: 'location', remove: (x) => ({ ...x, stations: x.stations.filter((v) => v !== s) }) });
    }
  }
  if (c.rentMin !== null || c.rentMax !== null) {
    out.push({
      key: 'rent',
      label: `賃料 ${range(c.rentMin, c.rentMax, '万円')}${c.inclFee ? '（管理費込み）' : ''}`,
      section: 'rent',
      remove: (x) => ({ ...x, rentMin: null, rentMax: null }),
    });
  }
  for (const [id, label] of COST_FEATURES) {
    if (c.features.includes(id)) {
      out.push({ key: `f-${id}`, label, section: 'rent', remove: (x) => ({ ...x, features: x.features.filter((v) => v !== id) }) });
    }
  }
  if (c.layouts.length) {
    const labels = LAYOUT_OPTIONS.filter((o) => c.layouts.includes(o.id)).map((o) => o.label);
    out.push({ key: 'layout', label: labels.join('・'), section: 'layout', remove: (x) => ({ ...x, layouts: [] }) });
  }
  if (c.walk !== null) out.push({ key: 'walk', label: `駅徒歩${c.walk}分以内`, section: 'walk', remove: (x) => ({ ...x, walk: null }) });
  if (c.areaMin !== null || c.areaMax !== null) {
    out.push({ key: 'area', label: `面積 ${range(c.areaMin, c.areaMax, '㎡')}`, section: 'area', remove: (x) => ({ ...x, areaMin: null, areaMax: null }) });
  }
  if (c.age !== null) {
    out.push({ key: 'age', label: c.age === 0 ? '新築' : `築${c.age}年以内`, section: 'age', remove: (x) => ({ ...x, age: null }) });
  }
  for (const t of c.types) {
    const label = TYPE_OPTIONS.find((o) => o.id === t)!.label;
    out.push({ key: `bt-${t}`, label, section: 'building', remove: (x) => ({ ...x, types: x.types.filter((v) => v !== t) }) });
  }
  for (const s of c.structures) {
    const label = STRUCT_OPTIONS.find((o) => o.id === s)!.label;
    out.push({ key: `sc-${s}`, label, section: 'building', remove: (x) => ({ ...x, structures: x.structures.filter((v) => v !== s) }) });
  }
  if (c.twoOnly) {
    const label = dataset().caps.twoOkComplete ? '二人入居可' : '二人入居不可を除く';
    out.push({ key: 'two', label, section: 'two', remove: (x) => ({ ...x, twoOnly: false }) });
  }
  for (const f of c.features) {
    if (COST_FEATURES.some(([id]) => id === f)) continue;
    const label = `${FEATURE_LABEL.get(f) ?? f}${dataset().caps.pending.has(f) ? '（準備中）' : ''}`;
    out.push({ key: `f-${f}`, label, section: 'features', remove: (x) => ({ ...x, features: x.features.filter((v) => v !== f) }) });
  }
  for (const s of c.sources) {
    out.push({ key: `src-${s}`, label: SOURCE_LABEL[s], section: 'source', remove: (x) => ({ ...x, sources: x.sources.filter((v) => v !== s) }) });
  }
  if (c.offSuumo) out.push({ key: 'ns', label: 'SUUMO に無い部屋', section: 'source', remove: (x) => ({ ...x, offSuumo: false }) });
  if (c.newDays !== null) {
    out.push({ key: 'new', label: c.newDays === 1 ? '本日の新着' : `${c.newDays}日以内の新着`, section: 'new', remove: (x) => ({ ...x, newDays: null }) });
  }
  return out;
}

/** すべての絞り込みを解除する（並び順は残す） */
export function cleared(c: Conditions): Conditions {
  return { ...DEFAULTS, sort: c.sort === 'commute' || c.sort === 'fair' ? 'rec' : c.sort };
}
