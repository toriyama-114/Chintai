// お気に入りの部屋を、まとめてAI評価する。
//
// - 1件ずつ順番に評価する（OpenAI への同時の呼び出しを増やさず、途中で止められるようにするため）。
// - 進み具合はモジュールに持つので、お気に入りの画面からほかの画面に移っても続く。ページを閉じる・再読み込みすると止まる。
// - 1件の評価の仕方（詳細の読み込み → 材料づくり → ローカル版のサーバーか、このブラウザから OpenAI）は、部屋の詳細と同じ。
import { useSyncExternalStore } from 'react';
import type { Property } from '../data/properties';
import type { Conditions } from './conditions';
import { loadDetail } from './detail';
import { reviewFavorite } from './favorite-review';
import { reviewCloud } from './review-cloud';
import { announceSaved, heldApiKey, requestStatus, reviewDirectly, reviewInput, reviewLocally, reviewUrl, type ReviewStatus } from './review-client';

export type ItemState = 'waiting' | 'running' | 'done' | 'failed' | 'skipped';
export interface BatchItem {
  id: string;
  name: string;
  state: ItemState;
  error?: string;
}
export interface BatchState {
  running: boolean;
  /** 止めるよう頼まれた（評価中の1件が終わったら止まる） */
  stopping: boolean;
  items: BatchItem[];
}

export interface RunHooks {
  update(id: string, change: Partial<BatchItem>): void;
  stopped(): boolean;
}

/** 部屋を1件ずつ順番に評価する。失敗しても次へ進む。止めるよう頼まれたら、残りは評価せずに skipped にする。 */
export async function runBatch(rooms: Property[], review: (p: Property) => Promise<void>, { update, stopped }: RunHooks) {
  for (const p of rooms) {
    if (stopped()) {
      update(p.id, { state: 'skipped' });
      continue;
    }
    update(p.id, { state: 'running' });
    try {
      await review(p);
      update(p.id, { state: 'done' });
    } catch (err) {
      update(p.id, { state: 'failed', error: err instanceof Error ? err.message : '評価できませんでした。' });
    }
  }
}

/** items を limit 件ずつ並行して処理する（結果の並びは items と同じ）。 */
export async function inPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export const roomName = (p: Property) => (p.room ? `${p.name} ${p.room}号室` : p.name);

export interface BatchOptions {
  /** 類似募集との比較に使う、いま募集中の部屋 */
  listings: Property[];
  /** ふたりの条件（通勤時間と家賃の上限を、採点の材料として渡す） */
  c: Conditions;
  /** true なら、このブラウザから OpenAI を呼ぶ（キーは heldApiKey） */
  direct: boolean;
}

/** 1件を評価して保存する。部屋の詳細の「AIで評価する」と同じ材料・同じ保存先。 */
export async function reviewRoom(p: Property, { listings, c, direct }: BatchOptions): Promise<void> {
  // 詳細が取れないとき（公開サイト・募集終了など）は、一覧の情報だけで評価する（部屋の詳細と同じ）。
  const detail = await loadDetail(p).catch(() => null);
  const input = reviewInput(p, detail, reviewFavorite(p, listings), c);
  if (direct) {
    const apiKey = heldApiKey();
    if (!apiKey) throw new Error('OpenAIのAPIキーを入力してください。');
    const built = await reviewDirectly(p, input, apiKey);
    const client = await reviewCloud();
    if (!client) throw new Error('評価はできましたが、保存先に接続できず保存できませんでした。');
    await client.putSaved(built).catch(() => {
      throw new Error('評価はできましたが、保存できませんでした。');
    });
  } else {
    const local: ReviewStatus = await requestStatus(reviewUrl(p));
    await reviewLocally(p, input, local.saved?.savedAt ?? null);
  }
  announceSaved(p.id);
}

// ---- アプリ全体で1つの一括評価 ----

let state: BatchState = { running: false, stopping: false, items: [] };
const listeners = new Set<() => void>();

function set(next: BatchState) {
  state = next;
  listeners.forEach((fn) => fn());
}
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

export function useReviewBatch(): BatchState {
  return useSyncExternalStore(subscribe, () => state);
}

export function startBatch(rooms: Property[], options: BatchOptions, review = reviewRoom): Promise<void> {
  if (state.running || !rooms.length) return Promise.resolve();
  set({ running: true, stopping: false, items: rooms.map((p) => ({ id: p.id, name: roomName(p), state: 'waiting' })) });
  const update = (id: string, change: Partial<BatchItem>) =>
    set({ ...state, items: state.items.map((item) => (item.id === id ? { ...item, ...change } : item)) });
  const step = async (p: Property) => {
    try {
      await review(p, options);
    } catch (err) {
      // キーが違う（OpenAI に断られてキーを捨てた）ときは、残りも同じ理由で失敗するので止める
      if (options.direct && !heldApiKey()) set({ ...state, stopping: true });
      throw err;
    }
  };
  return runBatch(rooms, step, { update, stopped: () => state.stopping }).finally(() => set({ ...state, running: false, stopping: false }));
}

export function stopBatch() {
  if (state.running && !state.stopping) set({ ...state, stopping: true });
}

/** 終わった一括評価の結果を消す。 */
export function clearBatch() {
  if (!state.running) set({ running: false, stopping: false, items: [] });
}
