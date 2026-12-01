// アプリが表示する物件データ一式。次の順に探す。どちらも無ければ物件は 0 件で、アプリは案内だけを表示する。
//   1. ./data/properties.json … 自分の PC で起動したとき（npm run fetch で作る実データ）
//   2. 暗号化して GitHub に置いたデータ … 公開サイトを鍵付きリンクで開いたとき（remote.ts）
import { FEATURE_LABEL, type Property } from './properties';
import { decryptJson, takeKey } from './remote';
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
  /** 設備ごとの調査を終えた日時（設備 ID → ISO 形式）。ここにある設備は、全物件について有無が分かっている */
  scanned: Record<string, string>;
  /** 調べる予定の設備（fetch.config.json の scanFeatures）。調べ終えていないものも含む */
  planned: string[];
  /** 全物件の構造を調べ終えている（構造で絞り込んだ一覧を、4 つの区分すべてについて読み終えた） */
  structureScanned?: boolean;
}

export interface Dataset {
  /** データを取得した日時。物件が 1 件も無いとき（読み込めていないとき）は null */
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
    /**
     * これから調べる予定で、まだ絞り込みには使えないこだわり条件（準備中）。
     * 選んでおくことはできる（共有ボードで相手にも見える）が、調べ終えるまで絞り込みには効かない。
     */
    pending: Set<string>;
    /** 「情報の新しさ」で絞り込める */
    newDays: boolean;
  };
}

/** 取得を途中で打ち切ったエリアがあるときの注記。無ければ空文字。エリアが多いときは件数だけを示す。 */
export function truncationNote(scope: FetchScope | null): string {
  const cut = scope?.areas.filter((a) => a.truncated) ?? [];
  if (!scope || cut.length === 0) return '';
  const who = cut.length <= 3 ? `${cut.map((a) => a.name).join('・')}は` : `${scope.areas.length}エリア中${cut.length}エリアは`;
  return `${who}件数が多く、一部だけ取得しています。`;
}

const WARD_ORDER = new Map(WARDS.map((w, i) => [w.name, i]));

/** ID → 物件。別のサイトの同じ部屋をまとめた物件は、まとめられた側の ID（aliases）からも引ける。 */
function indexById(properties: Property[]): Map<string, Property> {
  const map = new Map<string, Property>();
  for (const p of properties) for (const alias of p.aliases ?? []) map.set(alias, p);
  for (const p of properties) map.set(p.id, p);
  return map;
}

export function buildDataset(properties: Property[], updatedAt: string | null, scope: FetchScope | null): Dataset {
  const counts = new Map<string, WardInfo>();
  for (const p of properties) {
    const info = counts.get(p.ward);
    if (info) info.count++;
    else {
      const pref = (p.address.match(/^(東京都|北海道|(?:京都|大阪)府|.{2,3}県)/) ?? [])[1] ?? 'その他';
      counts.set(p.ward, { name: p.ward, group: pref, count: 1 });
    }
  }
  const wards = [...counts.values()].sort(
    (a, b) => (WARD_ORDER.get(a.name) ?? 999) - (WARD_ORDER.get(b.name) ?? 999) || a.name.localeCompare(b.name, 'ja'),
  );

  // 全物件について分かるのは、一覧から読み取れる項目と、設備ごとの調査を終えた項目（scripts/suumo/scan.mjs）。
  // 取得時に指定した条件は全物件が満たしているので、絞り込みの選択肢には出さない。
  const fixed = new Set(scope?.conditions.features ?? []);
  const features = new Set(['f2', 'top', 'nodep', 'nokey', ...Object.keys(scope?.scanned ?? {})].filter((f) => FEATURE_LABEL.has(f) && !fixed.has(f)));
  const pending = new Set((scope?.planned ?? []).filter((f) => FEATURE_LABEL.has(f) && !fixed.has(f) && !features.has(f)));

  return {
    updatedAt,
    properties,
    byId: indexById(properties),
    wards,
    scope,
    caps: {
      twoOkComplete: properties.every((p) => p.twoOk !== null),
      // 調べたあとに載った部屋など、構造がまだ分からない物件が少し混じることがある（構造で絞り込むと出なくなる）
      structure: Boolean(scope?.structureScanned) || properties.every((p) => p.structure !== null),
      features,
      pending,
      newDays: properties.some((p) => p.daysAgo !== null),
    },
  };
}

// アップロード用に小さくしたデータ（scripts/compact.mjs）では、作り直せる項目や null の項目が省かれている
type Omitted = 'source' | 'url' | 'room' | 'structure' | 'direction' | 'twoOk';
type RawProperty = Omit<Property, 'daysAgo' | 'score' | Omitted> & Partial<Pick<Property, Omitted>> & { firstSeen?: string | null };

/** 「物件コード_種類」に縮めた画像の指定を URL に戻す。URL のままならそのまま返す。 */
function imageUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const m = value.match(/^(\d+)_(\w+)$/);
  return m ? `https://img01.suumo.com/front/gazo/fr/bukken/${m[1].slice(-3)}/${m[1]}/${m[1]}_${m[2]}.jpg` : value;
}

interface RawDataset {
  source: 'suumo';
  updatedAt: string;
  areas: FetchScope['areas'];
  conditions: FetchScope['conditions'];
  featureScan?: Record<string, string>;
  structureScan?: Record<string, string>;
  scanFeatures?: string[];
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
      // 省かれているのは SUUMO の物件だけ（scripts/compact.mjs）
      source: p.source ?? 'suumo',
      url: p.url ?? `https://suumo.jp/chintai/jnc_${p.id.slice(1)}/`,
      room: p.room ?? '',
      plan: imageUrl(p.plan),
      image: imageUrl(p.image),
      structure: p.structure ?? null,
      direction: p.direction ?? null,
      twoOk: p.twoOk ?? null,
      daysAgo: firstSeen ? Math.max(0, Math.floor((now - Date.parse(firstSeen)) / DAY)) : null,
      score: Math.min(1, Math.max(0, 1.5 - ratio)),
    };
  });
  return buildDataset(properties, raw.updatedAt, {
    areas: raw.areas,
    conditions: raw.conditions,
    scanned: raw.featureScan ?? {},
    planned: raw.scanFeatures ?? [],
    structureScanned: ['rc', 'steel', 'wood', 'other'].every((g) => Boolean(raw.structureScan?.[g])),
  });
}

let current: Dataset | null = null;

/** いま使っている物件データ。まだ読み込めていなければ、物件が 0 件のデータ。 */
export function dataset(): Dataset {
  return (current ??= buildDataset([], null, null));
}

export function setDataset(d: Dataset) {
  current = d;
}

/**
 * リモートのデータの読み込み結果。
 *   'none'    … 鍵が無い、またはリモートのデータを使わない環境
 *   'ok'      … 復号して表示している
 *   'bad-key' … 鍵が合わない（鍵が作り直された、リンクが欠けている など）
 *   'no-data' … 暗号化データを取得できなかった
 */
export type RemoteStatus = 'none' | 'ok' | 'bad-key' | 'no-data';

let remote: RemoteStatus = 'none';
export const remoteStatus = () => remote;

function isRaw(v: unknown): v is RawDataset {
  const raw = v as RawDataset | null;
  return Boolean(raw) && Array.isArray(raw!.properties) && raw!.properties.length > 0;
}

async function loadLocal(): Promise<boolean> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}data/properties.json`, { cache: 'no-store' });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return false;
    const raw: unknown = await res.json();
    if (!isRaw(raw)) return false;
    setDataset(fromRaw(raw));
    return true;
  } catch {
    return false;
  }
}

async function loadRemote(url: string, key: string): Promise<RemoteStatus> {
  let data: ArrayBuffer;
  try {
    // 数 MB あるので、ブラウザのキャッシュを使う（配信元が数分おきに更新を確認させる）
    const res = await fetch(url);
    if (!res.ok) return 'no-data';
    data = await res.arrayBuffer();
  } catch {
    return 'no-data';
  }
  try {
    const raw = await decryptJson(data, key);
    if (!isRaw(raw)) return 'bad-key';
    setDataset(fromRaw(raw));
    return 'ok';
  } catch {
    return 'bad-key';
  }
}

/** 起動時に 1 回だけ呼ぶ。物件データがあれば読み込む。無ければ 0 件のまま（アプリは案内を表示する）。 */
export async function loadDataset(): Promise<Dataset> {
  // 鍵は先に取り出しておく（URL の # 以降から消すため）
  const key = takeKey();
  const url = import.meta.env.VITE_REMOTE_DATA_URL as string | undefined;
  if (!(await loadLocal()) && url && key) remote = await loadRemote(url, key);
  return dataset();
}
