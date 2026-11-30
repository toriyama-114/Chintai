// アプリが表示する物件データ一式。
// ./data/properties.json（npm run fetch で作る、自分たち専用の実データ）があればそれを、
// 無ければサンプル物件を使う。公開サイトにはこのファイルが無いので、常にサンプルになる。
import { FEATURE_LABEL, generateSample, type Property } from './properties';
import { WARDS } from './stations';

export interface WardInfo {
  name: string;
  group: string;
  count: number;
}

/** 実データを取得したときの条件（fetch.config.json の内容） */
export interface FetchScope {
  areas: { name: string; pages: number; total: number; truncated: boolean }[];
  conditions: {
    rentMin: number | null;
    rentMax: number | null;
    inclFee: boolean;
    layouts: string[];
    walkMax: number | null;
    areaMin: number | null;
    areaMax: number | null;
    ageMax: number | null;
    types: string[];
    features: string[];
  };
}

export interface Dataset {
  source: 'sample' | 'suumo';
  updatedAt: string | null;
  properties: Property[];
  byId: Map<string, Property>;
  wards: WardInfo[];
  scope: FetchScope | null;
  caps: {
    /** 全物件の二人入居可否が分かっている */
    twoOkComplete: boolean;
    /** 構造で絞り込める */
    structure: boolean;
    /** 絞り込みに使えるこだわり条件 */
    features: Set<string>;
    /** 「情報の新しさ」で絞り込める */
    newDays: boolean;
  };
}

const WARD_ORDER = new Map(WARDS.map((w, i) => [w.name, i]));
const WARD_GROUP = new Map(WARDS.map((w) => [w.name, w.group]));

function build(source: Dataset['source'], properties: Property[], updatedAt: string | null, scope: FetchScope | null): Dataset {
  const counts = new Map<string, WardInfo>();
  for (const p of properties) {
    const info = counts.get(p.ward);
    if (info) info.count++;
    else {
      const pref = (p.address.match(/^(東京都|北海道|(?:京都|大阪)府|.{2,3}県)/) ?? [])[1] ?? 'その他';
      counts.set(p.ward, { name: p.ward, group: source === 'sample' ? WARD_GROUP.get(p.ward) ?? pref : pref, count: 1 });
    }
  }
  const wards = [...counts.values()].sort(
    (a, b) => (WARD_ORDER.get(a.name) ?? 999) - (WARD_ORDER.get(b.name) ?? 999) || a.name.localeCompare(b.name, 'ja'),
  );

  // 実データで全物件について分かるのは、一覧から読み取れる項目だけ。
  // 取得時に指定した条件は全物件が満たしているので、絞り込みの選択肢には出さない。
  const fixed = new Set(scope?.conditions.features ?? []);
  const features =
    source === 'sample' ? new Set(FEATURE_LABEL.keys()) : new Set(['f2', 'top', 'nodep', 'nokey'].filter((f) => !fixed.has(f)));

  return {
    source,
    updatedAt,
    properties,
    byId: new Map(properties.map((p) => [p.id, p])),
    wards,
    scope,
    caps: {
      twoOkComplete: properties.every((p) => p.twoOk !== null),
      structure: properties.every((p) => p.structure !== null),
      features,
      newDays: properties.some((p) => p.daysAgo !== null),
    },
  };
}

type RawProperty = Omit<Property, 'daysAgo' | 'score'> & { firstSeen?: string | null };

interface RawDataset {
  source: 'suumo';
  updatedAt: string;
  areas: FetchScope['areas'];
  conditions: FetchScope['conditions'];
  properties: RawProperty[];
}

const DAY = 24 * 60 * 60 * 1000;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

/** 取得した JSON → アプリの物件データ。おすすめ順の基礎点は「同じエリアの中での㎡単価の安さ」で付ける。 */
export function fromRaw(raw: RawDataset, now = Date.now()): Dataset {
  const perSqm = (p: RawProperty) => (p.rent + p.fee) / p.area;
  const byWard = new Map<string, number[]>();
  for (const p of raw.properties) {
    const list = byWard.get(p.ward);
    if (list) list.push(perSqm(p));
    else byWard.set(p.ward, [perSqm(p)]);
  }
  const medians = new Map([...byWard].map(([ward, list]) => [ward, median(list)]));

  const properties = raw.properties.map(({ firstSeen, ...p }): Property => {
    const ratio = perSqm(p) / (medians.get(p.ward) || perSqm(p));
    return {
      ...p,
      daysAgo: firstSeen ? Math.max(0, Math.floor((now - Date.parse(firstSeen)) / DAY)) : null,
      score: Math.min(1, Math.max(0, 1.5 - ratio)),
    };
  });
  return build('suumo', properties, raw.updatedAt, { areas: raw.areas, conditions: raw.conditions });
}

let current: Dataset | null = null;

/** いま使っている物件データ。未設定ならサンプル。 */
export function dataset(): Dataset {
  return (current ??= build('sample', generateSample(), null, null));
}

export function setDataset(d: Dataset) {
  current = d;
}

/** 起動時に 1 回だけ呼ぶ。実データがあれば読み込み、無ければサンプルのまま。 */
export async function loadDataset(): Promise<Dataset> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}data/properties.json`, { cache: 'no-store' });
    if (res.ok && (res.headers.get('content-type') ?? '').includes('json')) {
      const raw = (await res.json()) as RawDataset;
      if (Array.isArray(raw.properties) && raw.properties.length > 0) setDataset(fromRaw(raw));
    }
  } catch {
    // 公開サイトなど、実データが無い環境ではサンプルを使う
  }
  return dataset();
}
