// AI評価のクラウド保存。
//
// - 評価（点数・コメント・根拠）は、共有ボードと同じ鍵で暗号化して Firebase に置く。鍵付きリンクを開いた端末なら読める。
// - 書き込むのは、PC のローカル版（scripts/review-cloud.mjs）と、公開サイトで採点したブラウザ（RoomReview.tsx）。
// - 共有ボード（/boards/…）は 30 秒ごとに丸ごと読むので、大きな評価データは別の場所（/reviews/…）に分けている。
//
// データベース上の形:
//   /reviews/<ボードID>/saved/<物件IDを鍵と混ぜたハッシュ> = 暗号化した評価
import { BOARD_DB_URL } from '../board-config';
import { storedKey } from '../data/remote';
import { boardVault } from './board';
import type { ReviewTopic } from './review-topics';

// score が無いのは、採点を入れる前に保存した評価。null は、AIが「判断材料がない」とした項目。
export type SavedTopic = ReviewTopic & { aiComment: string; score?: number | null; estimated?: boolean };

export interface SavedReview {
  roomId: string;
  savedAt: string;
  model?: string;
  facts?: string[];
  /** 周辺施設を地図データで調べられたときだけ入る（place は検索の中心にした町丁目） */
  map?: { place: string };
  /** 貸主や仲介会社が強調しない懸念点。この確認を入れる前に保存した評価には無い（空の配列は「見つからなかった」）。 */
  concerns?: ReviewConcern[];
  topics: SavedTopic[];
}

export interface ReviewConcern {
  /** 「不利な条件」「記載なし」「見せ方」のどれか */
  kind: string;
  title: string;
  /** 掲載情報のどの事実からそう考えたか */
  basis: string;
  /** 内見や問い合わせで何を見るか、どう聞くか */
  ask: string;
}

export interface ReviewCloud {
  /** 保存されている評価（ID が複数あるときは、いちばん新しいもの） */
  loadSaved(ids: string[]): Promise<SavedReview | null>;
  putSaved(saved: SavedReview): Promise<void>;
}

type FetchFn = (
  url: string,
  init?: { method?: string; body?: string; keepalive?: boolean },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const ROOM_ID = /^(?:[sdheb]\d{1,24}|[pr][0-9A-Za-z_]{1,32})$/;

export async function createReviewCloud(dbUrl: string, keyB64: string, fetchFn: FetchFn = fetch): Promise<ReviewCloud> {
  const { id: boardId, digest, seal, open } = await boardVault(keyB64);
  const base = `${dbUrl.replace(/\/+$/, '')}/reviews/${boardId}/saved`;
  const path = async (id: string) => {
    if (!ROOM_ID.test(id)) throw new Error('bad room id');
    return `${base}/${(await digest(`review:${id}:`)).slice(0, 24)}.json`;
  };

  return {
    async loadSaved(ids) {
      const found = await Promise.all(ids.map(async (id) => {
        const res = await fetchFn(await path(id));
        if (!res.ok) throw new Error(`review read failed: ${res.status}`);
        const saved = await open<SavedReview>(await res.json());
        // 別の部屋の評価を誤って見せないよう、中身の ID も確かめる
        return saved && saved.roomId === id && typeof saved.savedAt === 'string' && Array.isArray(saved.topics) ? saved : null;
      }));
      return found.filter((s): s is SavedReview => s !== null).sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0] ?? null;
    },

    async putSaved(saved) {
      // keepalive は付けない（評価は数十KBあり、keepalive で送れる大きさの上限を超えることがある）
      const res = await fetchFn(await path(saved.roomId), { method: 'PUT', body: JSON.stringify(await seal(saved)) });
      if (!res.ok) throw new Error(`review write failed: ${res.status}`);
    },
  };
}

// ---- アプリ全体で使う 1 つの保存先 ----

let pending: Promise<ReviewCloud | null> | undefined;

/** いま使えるクラウドの保存先。鍵が無い・保存先が未設定の環境では null。 */
export function reviewCloud(): Promise<ReviewCloud | null> {
  pending ??= (async () => {
    const key = storedKey();
    // 暗号化の機能は https か localhost でしか使えない
    if (!BOARD_DB_URL || !key || typeof crypto === 'undefined' || !crypto.subtle) return null;
    try {
      return await createReviewCloud(BOARD_DB_URL, key);
    } catch {
      return null;
    }
  })();
  return pending;
}
