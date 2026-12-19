// 内見チェック: 内見した部屋ごとのチェックリスト（確認した項目・採寸・メモ・判定）。
//
// - 項目は、紙の「賃貸物件 内見チェックリスト（1物件用）」と同じ並び。
// - 部屋ごとに 1 つ、項目ごとに「値と、変えた時刻」を持つ。ふたりが同じ部屋の別の項目を同時に付けても、
//   項目ごとに新しいほうを残すので、どちらの入力も消えない。
// - 保存先は、共有ボードが使えればそこ（/boards/…/checks/…）。この端末にも必ず控えを置き、
//   共有ボードに保存できなかった分（圏外・ルールが古いなど）は、つながったときに送り直す。
//   内見の現場で入力したものを、通信の都合で失わないため。
import { useEffect, useState, useSyncExternalStore } from 'react';
import { board, initialBoard, type BoardCheck, type BoardClient, type BoardState } from './board';
import { loadShared } from './favorites';

// ---- 項目 ----

export interface CheckSection {
  /** 紙のチェックリストの番号 */
  no: string;
  title: string;
  items: [id: string, label: string][];
}

/** チェックを付ける項目。ID は保存に使うので、変えない（文言は変えてよい） */
export const CHECK_SECTIONS: CheckSection[] = [
  {
    no: '01',
    title: '室内・設備',
    items: [
      ['a1', '2LDKで、6畳以上の居室があるか'],
      ['a2', '窓を閉めたときの外の音・上下左右の生活音'],
      ['a3', '隣室との壁の材質・騒音の相談歴'],
      ['a4', '日当たり・窓からの視線・換気のしやすさ'],
      ['a5', '結露跡・カビ・収納や排水口の臭い'],
      ['a6', '混合水栓かサーモスタット水栓か'],
      ['a7', '追いだき機能・浴室乾燥機の有無'],
      ['a8', '水圧・排水・水漏れの跡'],
      ['a9', 'ガスコンロかIHか・都市ガスかプロパンか'],
      ['a10', '全室の床材・収納の奥行き・家具の配置'],
      ['a11', 'エアコンの年式・故障時の修理負担'],
      ['a12', 'コンセントの位置と数・ブレーカーの容量'],
      ['a13', '携帯の電波・光回線の配線方式'],
      ['a14', 'ネットの個別契約・回線工事の可否'],
    ],
  },
  {
    no: '02',
    title: '共用部・周辺環境',
    items: [
      ['b1', 'RC造か・2階以上ならエレベーターの有無'],
      ['b2', 'オートロック・宅配ボックスの有無'],
      ['b3', '玄関・階段・廊下から家電を搬入できるか'],
      ['b4', 'ごみ置き場・共用廊下の清掃・注意の掲示'],
      ['b5', '駅までの道・スーパーの場所・夜の明るさ'],
      ['b6', '周辺の騒音や臭い・ハザードマップ'],
    ],
  },
  {
    no: '04',
    title: '申込み前の確認',
    items: [
      ['d1', '管理費や必須サービス込みの月額'],
      ['d2', '任意費用を外した初期費用の総額'],
      ['d3', '入居可能日・家賃が発生する日'],
      ['d4', '保証会社の初回・月額・年間費用'],
      ['d5', '普通借家か定期借家か・契約期間'],
      ['d6', '更新料・事務手数料・再契約の可否'],
      ['d7', '短期解約の違約金と対象期間'],
      ['d8', '解約の予告期限・退去月の日割り'],
      ['d9', '敷金から必ず引かれる金額'],
      ['d10', '退去時の室内・エアコン清掃費'],
      ['d11', '原状回復の特約と自己負担の範囲'],
      ['d12', '契約成立の時点・撤回時の返金条件'],
    ],
  },
];

/** 採寸メモ（cm）。項目の ID は m_<場所>_<幅・奥行・高さ> */
export const MEASURE_PLACES: [id: string, label: string][] = [
  ['fridge', '冷蔵庫置き場'],
  ['washer', '洗濯機置き場'],
  ['entry', '玄関・搬入口'],
  ['furniture', '家具の設置場所'],
];
export const MEASURE_DIMS: [id: string, label: string][] = [['w', '幅'], ['d', '奥行'], ['h', '高さ']];
export const measureField = (place: string, dim: string) => `m_${place}_${dim}`;

export const MEMO_FIELDS: [id: string, label: string][] = [
  ['memo_good', '良かった点'],
  ['memo_concern', '気になる点・修繕希望'],
  ['memo_waiting', '確認待ち・回答期限'],
  ['memo_next', '次にすること'],
];
/** メモ 1 つの長さの上限（文字） */
export const MEMO_MAX = 400;

/** 内見したあとの判定 */
export const VERDICTS: [id: string, label: string][] = [['keep', '候補に残す'], ['hold', '保留'], ['pass', '見送る']];
export const VERDICT_LABEL = new Map(VERDICTS);

const ITEM_IDS = new Set(CHECK_SECTIONS.flatMap((s) => s.items.map(([id]) => id)));
const MEASURE_IDS = new Set(MEASURE_PLACES.flatMap(([p]) => MEASURE_DIMS.map(([d]) => measureField(p, d))));
const MEMO_IDS = new Set(MEMO_FIELDS.map(([id]) => id));
/** チェックを付ける項目の数 */
export const CHECK_TOTAL = ITEM_IDS.size;
/** 採寸の上限（cm） */
export const MEASURE_MAX = 9999;

// ---- 1 部屋分のチェック ----

export type CheckValue = boolean | number | string | null;

export interface CheckDoc {
  /** 物件名の控え（募集が終わって物件データから消えても、どの部屋のチェックか分かるように） */
  name: string;
  /** 項目の ID → [値, 変えた時刻]。チェック = true/false、採寸 = 数値か null、メモ・判定（verdict）・訪問日（date）= 文字列 */
  f: Record<string, [value: CheckValue, at: number]>;
}

/** その項目に入れてよい値にそろえる。知らない項目や、入れられない値は undefined */
export function cleanValue(field: string, v: unknown): CheckValue | undefined {
  if (ITEM_IDS.has(field)) return typeof v === 'boolean' ? v : undefined;
  if (MEASURE_IDS.has(field)) {
    if (v === null) return null;
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(MEASURE_MAX, Math.round(v * 10) / 10) : undefined;
  }
  if (MEMO_IDS.has(field)) return typeof v === 'string' ? v.slice(0, MEMO_MAX) : undefined;
  if (field === 'verdict') return v === '' || (typeof v === 'string' && VERDICT_LABEL.has(v)) ? v : undefined;
  if (field === 'date') return v === '' || (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) ? v : undefined;
  return undefined;
}

/** 保存してあった内容を読む。知らない項目や壊れた値は捨てる。形が違えば null */
export function parseCheck(raw: unknown): CheckDoc | null {
  if (!raw || typeof raw !== 'object') return null;
  const { name, f } = raw as { name?: unknown; f?: unknown };
  if (!f || typeof f !== 'object') return null;
  const out: CheckDoc['f'] = {};
  for (const [field, pair] of Object.entries(f as Record<string, unknown>)) {
    if (!Array.isArray(pair) || typeof pair[1] !== 'number' || !Number.isFinite(pair[1])) continue;
    const value = cleanValue(field, pair[0]);
    if (value !== undefined) out[field] = [value, pair[1]];
  }
  return { name: typeof name === 'string' ? name.slice(0, 80) : '', f: out };
}

export const isChecked = (doc: CheckDoc | undefined, id: string) => doc?.f[id]?.[0] === true;
export const textOf = (doc: CheckDoc | undefined, field: string) => {
  const v = doc?.f[field]?.[0];
  return typeof v === 'string' ? v : '';
};
export const measureOf = (doc: CheckDoc | undefined, field: string) => {
  const v = doc?.f[field]?.[0];
  return typeof v === 'number' ? v : null;
};

/** チェックを付けた項目の数 */
export function checkedCount(doc: CheckDoc | undefined): number {
  return doc ? [...ITEM_IDS].filter((id) => isChecked(doc, id)).length : 0;
}

/** 何か入力してあるか（付けて外しただけのチェックは「入力なし」） */
export function hasContent(doc: CheckDoc | undefined): boolean {
  return !!doc && Object.values(doc.f).some(([v]) => v !== false && v !== null && v !== '');
}

/** 項目ごとに、新しく変えたほうを残してまとめる */
export function mergeChecks(a: CheckDoc, b: CheckDoc): CheckDoc {
  const f: CheckDoc['f'] = { ...a.f };
  for (const [field, theirs] of Object.entries(b.f)) {
    const mine = f[field];
    // 同じ時刻なら、どちらの端末でまとめても同じ結果になるように決める
    if (!mine || theirs[1] > mine[1] || (theirs[1] === mine[1] && JSON.stringify(theirs[0]) > JSON.stringify(mine[0]))) f[field] = theirs;
  }
  return { name: a.name || b.name, f };
}

const stable = (doc: CheckDoc) => JSON.stringify([doc.name, Object.keys(doc.f).sort().map((k) => [k, doc.f[k]])]);
export const sameCheck = (a: CheckDoc, b: CheckDoc) => stable(a) === stable(b);

/**
 * その部屋のチェックを引くときの ID。別のサイトの同じ部屋とまとめられて ID が変わった部屋は、
 * 古い ID で保存してあるチェックをそのまま使う。
 */
export function checkKey(docs: Record<string, CheckDoc>, p: { id: string; aliases?: string[] }): string {
  return [p.id, ...(p.aliases ?? [])].find((id) => docs[id]) ?? p.id;
}

// ---- 保存と同期 ----

const KEY = 'futaribeya:checks';

type KeyValue = Pick<Storage, 'getItem' | 'setItem'>;

export interface CheckStore {
  get(): Record<string, CheckDoc>;
  subscribe(fn: () => void): () => void;
  /** 項目を 1 つ変える。name は物件名の控え */
  set(id: string, name: string, field: string, value: CheckValue): void;
  /** その部屋のチェックを消す */
  remove(id: string): void;
  /** 共有ボードから読んだ内容を取り込む */
  adopt(remote: Record<string, BoardCheck>): void;
  /** 共有ボードに保存していない変更を、いま保存する */
  flush(): Promise<void>;
  /** 共有ボードに保存していない変更のある部屋 */
  unsaved(): string[];
}

interface StoreOptions {
  client: BoardClient | null;
  /** 起動時に読めた共有ボードの内容。読めなかったときは null */
  initial: Record<string, BoardCheck> | null;
  /** この端末の控えの置き場所 */
  storage?: KeyValue | null;
  /** 変えてから共有ボードに保存するまでの待ち時間（ミリ秒）。0 なら、flush を呼ぶまで保存しない */
  wait?: number;
  now?: () => number;
  onError?: (message: string) => void;
}

function readLocal(storage: KeyValue | null | undefined): { docs: Record<string, CheckDoc>; dirty: string[] } {
  try {
    const raw = JSON.parse(storage?.getItem(KEY) ?? 'null') as { docs?: Record<string, unknown>; dirty?: unknown } | null;
    const docs: Record<string, CheckDoc> = {};
    for (const [id, value] of Object.entries(raw?.docs ?? {})) {
      const doc = parseCheck(value);
      if (doc) docs[id] = doc;
    }
    const dirty = Array.isArray(raw?.dirty) ? raw.dirty.filter((id): id is string => typeof id === 'string' && id in docs) : [];
    return { docs, dirty };
  } catch {
    return { docs: {}, dirty: [] };
  }
}

export function createCheckStore(o: StoreOptions): CheckStore {
  const { client } = o;
  const now = o.now ?? Date.now;
  const wait = o.wait ?? 800;
  const local = readLocal(o.storage);
  let docs = local.docs;
  /** 共有ボードに保存していない変更のある部屋。共有ボードを使っていない端末でも付けておく（あとで使い始めたときに送るため） */
  const dirty = new Set(local.dirty);
  /** 消している途中の部屋（消し終わる前に読んだ古い内容で、戻してしまわないように） */
  const removing = new Set<string>();
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | null = null;
  /** 保存の失敗を知らせたか（つながらない間、何度も出さない） */
  let warned = false;

  const writeLocal = () => {
    try {
      o.storage?.setItem(KEY, JSON.stringify({ docs, dirty: [...dirty] }));
    } catch {
      // 保存できなくても、画面を開いているあいだは使えるようにする
    }
  };

  const commit = (next: Record<string, CheckDoc>) => {
    docs = next;
    writeLocal();
    for (const fn of listeners) fn();
  };

  const schedule = () => {
    if (!client || !wait) return;
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), wait);
  };

  async function saveOne(id: string): Promise<boolean> {
    const mine = docs[id];
    if (!client || !mine) {
      dirty.delete(id);
      return true;
    }
    try {
      // 最新を読み直して、項目ごとにまとめてから保存する（相手が同じ部屋に付けたチェックを消さない）
      const remote = await client.getCheck(id);
      const theirs = remote ? parseCheck(remote) : null;
      const merged = theirs ? mergeChecks(mine, theirs) : mine;
      if (!theirs || !sameCheck(merged, theirs)) await client.putCheck(id, merged);
      warned = false;
      const latest = docs[id];
      // 保存している間に消された
      if (!latest) return true;
      const next = mergeChecks(latest, merged);
      // 保存している間に変えた項目が無ければ、保存済み
      if (sameCheck(next, merged)) dirty.delete(id);
      if (sameCheck(next, latest)) writeLocal();
      else commit({ ...docs, [id]: next });
      return true;
    } catch {
      if (!warned) o.onError?.('内見チェックを共有できませんでした。この端末には保存してあります');
      warned = true;
      return false;
    }
  }

  async function flush(): Promise<void> {
    clearTimeout(timer);
    if (!client) return;
    while (running) await running;
    let ok = true;
    running = (async () => {
      for (const id of [...dirty]) ok = (await saveOne(id)) && ok;
    })();
    try {
      await running;
    } finally {
      running = null;
    }
    // 保存している間に変えた分は、続けて保存する。失敗したときは、次に読み直したときか、次に変えたときに送り直す
    if (ok && dirty.size) schedule();
  }

  function adopt(remote: Record<string, BoardCheck>) {
    const next: Record<string, CheckDoc> = {};
    let changed = false;
    for (const id of new Set([...Object.keys(docs), ...Object.keys(remote)])) {
      const mine = docs[id];
      if (removing.has(id)) continue;
      const theirs = remote[id] ? parseCheck(remote[id]) : null;
      if (mine && theirs) {
        next[id] = mergeChecks(mine, theirs);
        // この端末のほうが新しい項目があれば、送り直す
        if (!sameCheck(next[id], theirs)) dirty.add(id);
      } else if (theirs) {
        next[id] = theirs;
      } else if (mine && dirty.has(id)) {
        next[id] = mine;
      }
      // どれでもない = ほかの端末で消されたチェック。この端末でも消す
      if (!next[id] || !mine || !sameCheck(next[id], mine)) changed = true;
    }
    for (const id of dirty) if (!next[id]) dirty.delete(id);
    if (changed) commit(next);
    if (dirty.size) schedule();
  }

  if (o.initial) adopt(o.initial);

  return {
    get: () => docs,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    set(id, name, field, value) {
      const v = cleanValue(field, value);
      if (v === undefined) return;
      const cur = docs[id];
      const old = cur?.f[field];
      // 何も入っていない項目を空にする操作（付けていないチェックを外す、など）は、何もしない
      if (old ? old[0] === v : v === false || v === null || v === '') return;
      // 相手の端末の時計が進んでいても、いま変えたほうが新しくなるようにする
      const at = Math.max(now(), (old?.[1] ?? 0) + 1);
      dirty.add(id);
      commit({ ...docs, [id]: { name: cur?.name || name.slice(0, 80), f: { ...cur?.f, [field]: [v, at] } } });
      schedule();
    },
    remove(id) {
      if (!docs[id]) return;
      const { [id]: _gone, ...rest } = docs;
      dirty.delete(id);
      commit(rest);
      if (!client) return;
      removing.add(id);
      client
        .putCheck(id, null)
        .catch(() => o.onError?.('内見チェックを共有ボードから消せませんでした。通信状況を確認してください'))
        .finally(() => removing.delete(id));
    },
    adopt,
    flush,
    unsaved: () => [...dirty],
  };
}

// ---- アプリで使う 1 つの置き場所 ----

const REFRESH_MS = 30000;

function deviceStorage(): KeyValue | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

/**
 * @param loadState ボードを読み直す関数。お気に入りなどと読み込みを共用するために渡す（省略時はボードを直接読む）
 */
export function useChecks(onError?: (message: string) => void, loadState?: () => Promise<BoardState>) {
  const client = board();
  const [store] = useState(() => createCheckStore({ client, initial: initialBoard()?.checks ?? null, storage: deviceStorage(), onError }));
  const docs = useSyncExternalStore(store.subscribe, store.get);

  // ほかの端末での変更を取り込む（30 秒ごと、および画面に戻ってきたとき）
  useEffect(() => {
    if (!client) return;
    let stopped = false;
    const read = loadState ?? client.load.bind(client);
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const state = await loadShared(read);
        if (!stopped) store.adopt(state.checks);
      } catch {
        // つながらないときは、いまの表示のままにする
      }
    };
    const timer = window.setInterval(refresh, REFRESH_MS);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [client, store, loadState]);

  // 保存を待っている間に画面を閉じたり切り替えたりされても、変更を取りこぼさない
  useEffect(() => {
    const onLeave = () => void store.flush();
    const onHide = () => {
      if (document.hidden) void store.flush();
    };
    window.addEventListener('pagehide', onLeave);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', onLeave);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [store]);

  return { docs, set: store.set, remove: store.remove, shared: client !== null };
}
