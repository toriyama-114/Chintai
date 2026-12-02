// AI評価を頼む・読むための共通部分。部屋の詳細（RoomReview.tsx）と、お気に入りの一括評価（review-batch.ts）で使う。
//
// 評価の頼み方は2通り。
// - ローカル版（PC で npm start）: /api/favorite-review に POST すると、サーバーが OpenAI を呼んで保存する。
// - 公開サイト（鍵付きリンクを開いた端末）: このブラウザから OpenAI を直接呼び、結果を暗号化してクラウドに保存する（direct）。
import type { Property } from '../data/properties';
import type { Conditions } from './conditions';
import type { Detail } from './detail';
import type { reviewFavorite } from './favorite-review';
import { reviewCloud, type SavedReview } from './review-cloud';
import { evaluateTopics, reviewFacts, type ReviewTopic } from './review-topics';
import { nearbyLookup } from '../../scripts/nearby.mjs';
import { buildReview, describeProblem, generateReview } from '../../scripts/review-core.mjs';

export interface ReviewStatus {
  enabled: boolean;
  busy: boolean;
  error: string | null;
  saved: SavedReview | null;
  /** このPCのローカル版に保存されている評価の時刻。クラウドのほうが新しいときは saved と食い違う。 */
  localSavedAt?: string | null;
  /**
   * true なら、採点はこのブラウザからOpenAIを直接呼んで行う（公開サイトなど、ローカル版のAPIキーが無いとき）。
   * APIキーは画面で入力してもらい、結果は暗号化してクラウドに保存する。
   */
  direct?: boolean;
}

export interface ReviewInput {
  topics: ReviewTopic[];
  facts: string[];
  address?: string;
}

export const newer = (a: SavedReview | null, b: SavedReview | null) => (!a ? b : !b ? a : a.savedAt >= b.savedAt ? a : b);

// 公開サイトで入力されたOpenAIのAPIキー。このページを開いているあいだだけ変数に持ち、どこにも保存しない
// （localStorage・クッキー・クラウドのどれにも書かない。再読み込みやタブを閉じると消える）。
// 部屋の詳細と一括評価で同じキーを使う。
let heldKey = '';
const keyListeners = new Set<() => void>();
export const heldApiKey = () => heldKey;
export function holdApiKey(key: string) {
  if (heldKey === key) return;
  heldKey = key;
  keyListeners.forEach((fn) => fn());
}
export function onHeldKeyChange(fn: () => void) {
  keyListeners.add(fn);
  return () => void keyListeners.delete(fn);
}

export const lookupNearby = nearbyLookup();

export function reviewUrl(p: Property): string {
  const query = new URLSearchParams({ id: p.id });
  for (const alias of p.aliases ?? []) query.append('alias', alias);
  return `${import.meta.env.BASE_URL}api/favorite-review?${query}`;
}

export async function requestStatus(url: string, options?: RequestInit): Promise<ReviewStatus> {
  const response = await fetch(url, { cache: 'no-store', ...options });
  if (!response.headers.get('content-type')?.includes('application/json') || response.status === 403) {
    if (!options?.method && (response.ok || [403, 404].includes(response.status))) {
      return { enabled: false, busy: false, error: null, saved: null };
    }
    throw new Error('評価の保存先に接続できませんでした。');
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '保存した評価を読み込めませんでした。');
  if (typeof data.enabled !== 'boolean' || typeof data.busy !== 'boolean' ||
      (data.saved !== null && !Array.isArray(data.saved?.topics))) throw new Error('保存した評価の形式を確認してください。');
  return data;
}

/** クラウドに保存された評価。ok は、クラウドに読み書きできるか（読めないときは、この端末で分かる範囲だけを使う）。 */
export async function cloudSaved(p: Property): Promise<{ ok: boolean; saved: SavedReview | null }> {
  const client = await reviewCloud();
  if (!client) return { ok: false, saved: null };
  return client.loadSaved([p.id, ...(p.aliases ?? [])]).then((found) => ({ ok: true, saved: found }), () => ({ ok: false, saved: null }));
}

/** ローカル版とクラウドの評価を合わせた状態。新しいほうの評価を saved にする。 */
export function mergeStatus(local: ReviewStatus, cloud: { ok: boolean; saved: SavedReview | null }): ReviewStatus {
  return {
    ...local,
    saved: newer(local.saved, cloud.saved),
    localSavedAt: local.saved?.savedAt ?? null,
    enabled: local.enabled || cloud.ok,
    direct: !local.enabled && cloud.ok,
  };
}

export async function loadStatus(p: Property, signal?: AbortSignal): Promise<ReviewStatus> {
  const [local, cloud] = await Promise.all([requestStatus(reviewUrl(p), { signal }), cloudSaved(p)]);
  return mergeStatus(local, cloud);
}

/** AIに渡す材料。address は、周辺施設を地図データで調べるのに使う（無ければ調べない）。 */
export function reviewInput(p: Property, detail: Detail | null, market: ReturnType<typeof reviewFavorite>, c: Conditions): ReviewInput {
  return { topics: evaluateTopics(p, detail, market), facts: reviewFacts(p, detail, market, c), address: p.address || undefined };
}

/** このブラウザから OpenAI を呼んで評価する。キーの送り先は OpenAI だけ。キーが違うときは、覚えているキーを捨てる。 */
export async function reviewDirectly(p: Property, input: ReviewInput, apiKey: string): Promise<SavedReview> {
  try {
    const built = await buildReview({ id: p.id, ...input }, { generate: (facts) => generateReview(facts, { apiKey }), nearby: lookupNearby });
    holdApiKey(apiKey);
    return built;
  } catch (err) {
    if ((err as { status?: number })?.status === 401) holdApiKey('');
    throw new Error(describeProblem(err));
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * ローカル版のサーバーに評価を頼み、終わるまで待つ。previous は、頼む前にこのPCに保存されていた評価の時刻
 * （サーバーは、別のタブがすでに評価し直していたら二重に頼まないよう、これを照らし合わせる）。
 */
export async function reviewLocally(p: Property, input: ReviewInput, previous: string | null, { wait = sleep, interval = 1500 } = {}): Promise<SavedReview> {
  const url = reviewUrl(p);
  let status = await requestStatus(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ previous, ...input }),
  });
  while (status.busy) {
    await wait(interval);
    status = await requestStatus(url);
  }
  if (status.error) throw new Error(status.error);
  if (!status.saved || status.saved.savedAt === previous) throw new Error('評価が保存されませんでした。');
  return status.saved;
}

// 一括評価などで評価が保存されたことを、開いている部屋の詳細に知らせる（開いていれば読み直す）。
const savedListeners = new Set<(id: string) => void>();
export function announceSaved(id: string) {
  savedListeners.forEach((fn) => fn(id));
}
export function onReviewSaved(fn: (id: string) => void) {
  savedListeners.add(fn);
  return () => void savedListeners.delete(fn);
}
