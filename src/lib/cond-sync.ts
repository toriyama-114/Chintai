// 検索条件を、共有ボードと行き来させる部分。
//
// 守りたいこと: 同じリンクを知っている誰かが開いたり、条件を 1 つ変えたりしただけで、
// ほかの人が設定した条件が消えないこと。
//
// - 開いただけでは何も書き込まない。
// - 保存の直前に必ずボードの最新を読み直し、「自分が変えた項目だけ」をその上にのせる（3 者マージ）。
//   画面を開きっぱなしにしていた・電波が悪くて最新を読めていなかった、という状態で 1 つ変えても、
//   相手が設定したほかの項目はそのまま残る。
// - 最新を一度も読めていない間は、ボードに書き込まない。
// - 保存のたびに履歴を残す。まちがって消しても、前の条件に戻せる。
import { histId, type BoardClient, type BoardState, type HistEntry } from './board';
import { CONDITION_KEYS, LIST_KEYS, LIST_SEP } from './conditions';

/** 残しておく履歴の件数 */
export const MAX_HISTORY = 30;
/** 続けて条件を変えている間は、履歴を 1 件にまとめる。その「続けて」とみなす間隔 */
export const BURST_MS = 5 * 60 * 1000;
/** すでにボードにあった条件を履歴に写すときの ID の末尾（誰が写しても同じ ID になる） */
const SEED_TAIL = '00000000000';

const items = (s: string | null) => (s ? s.split(LIST_SEP).filter(Boolean) : []);

/** before にあって after で無くなった項目の数（「すべて解除」のような、まとめて外す変更を見分ける） */
function droppedKeys(before: string, after: string): number {
  const next = new URLSearchParams(after);
  return [...new Set(new URLSearchParams(before).keys())].filter((k) => !next.has(k)).length;
}

/**
 * 3 者マージ。base（自分が見始めたときの条件）から local（いまの画面の条件）へ変えた項目だけを、
 * remote（ボードにある最新の条件）にのせる。
 * エリアやこだわり条件のように複数選べる項目は、足した値・外した値の単位で反映する。
 */
export function mergeQuery(base: string, local: string, remote: string): string {
  const b = new URLSearchParams(base);
  const l = new URLSearchParams(local);
  const r = new URLSearchParams(remote);
  const extra = [...b.keys(), ...l.keys(), ...r.keys()].filter((k) => !CONDITION_KEYS.includes(k));
  const out = new URLSearchParams();
  for (const k of [...CONDITION_KEYS, ...new Set(extra)]) {
    const bv = b.get(k);
    const lv = l.get(k);
    const rv = r.get(k);
    let v: string | null;
    if (lv === bv) {
      v = rv;
    } else if (LIST_KEYS.includes(k)) {
      const before = items(bv);
      const mine = items(lv);
      const removed = before.filter((x) => !mine.includes(x));
      const theirs = items(rv).filter((x) => !removed.includes(x));
      const added = mine.filter((x) => !before.includes(x) && !theirs.includes(x));
      v = [...theirs, ...added].join(LIST_SEP);
    } else {
      v = lv;
    }
    if (v) out.set(k, v);
  }
  return out.toString();
}

export interface CondSync {
  /** このセッションで、ボードの最新を一度でも読めたか */
  readonly synced: boolean;
  /** まだボードに保存していない変更があるか */
  readonly dirty: boolean;
  /** 画面の条件が変わったことを伝える */
  setLocal(query: string): void;
  /** 変更をボードに保存する（最新を読み直してマージする）。保存できなければ reject */
  save(): Promise<void>;
  /** ボードを読み直し、ほかの端末での変更を取り込む。読んだ内容を返す */
  refresh(): Promise<BoardState>;
  /** ページを離れる直前用。通信の結果を待たずに、いま分かっている最新へマージして書き込む */
  flush(): void;
  /** 条件の履歴（新しい順）。同じ条件が続くところは 1 件にまとめる */
  history(): Promise<HistEntry[]>;
}

export interface CondSyncOptions {
  client: BoardClient;
  /** 起動時に読めたボードの内容。読めなかったら null */
  initial: BoardState | null;
  /** 画面が出発点にした条件（ボードの条件・リンクの条件・端末の控え・既定値のいずれか） */
  start: string;
  /** 条件付きのリンクで開いた場合 true。自分で条件を変えるまで、ボードの条件に切り替えない */
  pinned?: boolean;
  /** クエリ文字列を、この端末のデータに照らして決まった形にそろえる */
  canon: (query: string) => string;
  /** 画面の条件を差し替えてほしいとき（remote: ほかの端末の変更 / merged: 自分の変更と合わせた結果） */
  onAdopt: (query: string, why: 'remote' | 'merged') => void;
  /** ボードと一致した条件を端末に控える */
  remember?: (query: string) => void;
  now?: () => number;
}

export function createCondSync(o: CondSyncOptions): CondSync {
  const { client, canon } = o;
  const now = o.now ?? Date.now;
  /** 自分の変更の基準。ボードと一致していることが分かっている条件（最初は出発点の条件） */
  let base = o.start;
  let local = o.start;
  /** 最後に読んだ（または書いた）ボードの内容 */
  let remote: BoardState | null = o.initial;
  let pinned = o.pinned ?? false;
  let synced = o.initial !== null;
  let running: Promise<void> | null = null;
  /** 読み込みと保存の前後関係を見分ける番号。保存のたびに進める */
  let epoch = 0;
  /** この端末が最後に書いた履歴（続けて変えている間は同じ 1 件を書き換える） */
  let own: { id: string; at: number } | null = null;

  const dirty = () => local !== base;

  const byNewest = (a: HistEntry, b: HistEntry) => b.at - a.at || (a.id < b.id ? 1 : -1);

  /** state のボードに merged を書き込む。条件を書けなければ例外。履歴は書けなくても続ける。 */
  async function write(state: BoardState, merged: string, at: number): Promise<void> {
    epoch++;
    const cond = client.saveCond(merged, at);
    const extras: Promise<void>[] = [];
    let hist = [...state.hist];

    // いまボードにある条件が履歴に無ければ、先に写しておく
    // （履歴の仕組みが入る前に保存された条件や、古い版のアプリが保存した条件）
    if (state.cond !== null && hist[0]?.q !== state.cond) {
      const seedAt = Math.min(state.condAt ?? at - 1, at - 1);
      const seed = { id: histId(seedAt, SEED_TAIL), q: state.cond, at: seedAt };
      extras.push(client.saveHist(seed.id, seed.q, seed.at));
      hist = [...hist.filter((e) => e.id !== seed.id), seed];
    }

    // 続けて変えている間は、自分の履歴 1 件を書き換えていく（ほかの人の保存が間に入っていなければ）。
    // ただし項目をまとめて外す変更（すべて解除など）は、外す前の状態を残すために別の 1 件にする。
    const reuse =
      own !== null && at - own.at < BURST_MS && state.hist[0]?.id === own.id && droppedKeys(state.hist[0].q, merged) < 2;
    const entry = { id: reuse ? own!.id : histId(at), q: merged, at };
    own = { id: entry.id, at };
    extras.push(client.saveHist(entry.id, entry.q, entry.at));
    hist = [...hist.filter((e) => e.id !== entry.id), entry].sort(byNewest);
    for (const old of hist.slice(MAX_HISTORY)) extras.push(client.removeHist(old.id));

    const settled = Promise.allSettled(extras);
    await cond;
    await settled;
    remote = { ...state, cond: merged, condAt: at, hist: hist.slice(0, MAX_HISTORY) };
    epoch++;
  }

  async function run(given?: BoardState): Promise<void> {
    let state = given;
    while (dirty()) {
      const from = base;
      const snapshot = local;
      epoch++;
      const board = state ?? (await client.load());
      state = undefined;
      // ボードにまだ条件が無ければ、マージする相手がいないので自分の条件をそのまま書く
      const merged = mergeQuery(from, snapshot, board.cond ?? from);
      if (board.cond === null || merged !== board.cond) await write(board, merged, now());
      else remote = board;
      synced = true;
      pinned = false;

      const settledOn = canon(merged);
      // 保存している間にさらに条件を変えられていたら、その変更を新しい基準の上にのせ直す
      const next = local === snapshot ? settledOn : canon(mergeQuery(from, local, settledOn));
      base = settledOn;
      o.remember?.(settledOn);
      if (next !== local) {
        local = next;
        o.onAdopt(next, 'merged');
      }
    }
  }

  function start(given?: BoardState): Promise<void> {
    if (running) return running.then(() => (dirty() ? start() : undefined));
    const p = run(given).finally(() => {
      if (running === p) running = null;
    });
    running = p;
    return p;
  }

  /** 読んだボードの内容を取り込む */
  function apply(state: BoardState) {
    remote = state;
    synced = true;
    if (dirty()) {
      // 保存に失敗したままの変更があれば、読めたこの機会に保存し直す
      start(state).catch(() => {});
      return;
    }
    if (pinned || state.cond === null) return;
    const theirs = canon(state.cond);
    if (theirs === base) return;
    base = theirs;
    local = theirs;
    o.remember?.(theirs);
    o.onAdopt(theirs, 'remote');
  }

  async function refresh(): Promise<BoardState> {
    const seen = epoch;
    const state = await client.load();
    // 読んでいる間に保存が走っていたら、読んだ内容は古いかもしれないので使わない
    if (seen === epoch && !running) apply(state);
    return state;
  }

  return {
    get synced() {
      return synced;
    },
    get dirty() {
      return dirty();
    },

    setLocal(query) {
      local = query;
    },

    save() {
      return dirty() ? start() : Promise.resolve();
    },

    refresh,

    flush() {
      // 最新を一度も読めていないなら、何を上書きするか分からないので書かない
      if (!dirty() || !remote || !synced) return;
      const state = remote;
      const from = base;
      const merged = mergeQuery(from, local, state.cond ?? from);
      const settledOn = canon(merged);
      if (state.cond !== null && merged === state.cond) {
        base = settledOn;
        return;
      }
      base = settledOn;
      pinned = false;
      o.remember?.(settledOn);
      write(state, merged, now()).catch(() => {
        // 書けなかったら「未保存」に戻す（次に画面へ戻ったときに保存し直す）
        if (base === settledOn) base = from;
      });
      if (settledOn !== local) {
        local = settledOn;
        o.onAdopt(settledOn, 'merged');
      }
    },

    async history() {
      if (dirty()) await start().catch(() => {});
      const state = await refresh();
      const list = [...state.hist];
      // いまの条件が履歴に無ければ（履歴の仕組みが入る前に保存された条件など）、先頭に足して見せる
      if (state.cond !== null && list[0]?.q !== state.cond) {
        list.unshift({ id: 'current', q: state.cond, at: state.condAt ?? 0 });
      }
      return list.filter((e, i) => i === 0 || e.q !== list[i - 1].q);
    },
  };
}
