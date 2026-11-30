// 共有ボード: お気に入りと検索条件を Firebase Realtime Database に保存し、鍵を持つ端末のあいだで共有する。
//
// - どのボードを使うかは鍵から決まる（鍵付きリンクを開いた端末は、自動的に同じボードを見る）。
// - 保存する値は鍵で暗号化し、お気に入りの物件 ID も鍵と混ぜたハッシュにする。
//   データベース側には、誰のどんな条件・どの物件かは分からない。
// - お気に入りは 1 件ずつ別の場所に書くので、ふたりが同時に追加しても上書きし合わない。
//
// データベース上の形:
//   /boards/<ボードID>/favs/<物件IDのハッシュ> = 暗号化した { id, at }
//   /boards/<ボードID>/cond                    = 暗号化した { q, at }（q は URL のクエリ文字列）
import { BOARD_DB_URL } from '../board-config';
import { fromBase64Url } from '../data/remote';

export interface BoardState {
  /** お気に入りの物件 ID（新しく追加した順） */
  favs: string[];
  /** 最後に保存された検索条件（URL のクエリ文字列）。まだ無ければ null */
  cond: string | null;
}

export interface BoardClient {
  load(): Promise<BoardState>;
  setFav(id: string, on: boolean): Promise<void>;
  saveCond(query: string): Promise<void>;
}

type FetchFn = (
  url: string,
  init?: { method?: string; body?: string; keepalive?: boolean },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const text = new TextEncoder();

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function createBoard(dbUrl: string, keyB64: string, fetchFn: FetchFn = fetch): Promise<BoardClient> {
  const raw = fromBase64Url(keyB64);
  const aes = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const digest = async (label: string) => hex(await crypto.subtle.digest('SHA-256', concat(text.encode(label), raw)));
  const base = `${dbUrl.replace(/\/+$/, '')}/boards/${(await digest('board:')).slice(0, 32)}`;

  async function seal(value: unknown): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, text.encode(JSON.stringify(value)));
    return toBase64(concat(iv, new Uint8Array(data)));
  }

  async function open<T>(sealed: unknown): Promise<T | null> {
    if (typeof sealed !== 'string') return null;
    try {
      const bytes = fromBase64(sealed);
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, aes, bytes.slice(12));
      return JSON.parse(new TextDecoder().decode(plain)) as T;
    } catch {
      // 別の鍵で書かれた値や壊れた値は無視する
      return null;
    }
  }

  // 値の削除は「null を書き込む」で行う（Realtime Database では null の書き込みが削除になる）
  async function put(path: string, value: string | null) {
    // keepalive: 再読み込みやタブを閉じる直前に始めた保存も、最後まで送られるようにする
    const res = await fetchFn(`${base}${path}.json`, { method: 'PUT', body: JSON.stringify(value), keepalive: true });
    if (!res.ok) throw new Error(`board write failed: ${res.status}`);
  }

  return {
    async load() {
      const res = await fetchFn(`${base}.json`);
      if (!res.ok) throw new Error(`board read failed: ${res.status}`);
      const data = (await res.json()) as { favs?: Record<string, unknown>; cond?: unknown } | null;
      const entries = await Promise.all(Object.values(data?.favs ?? {}).map((v) => open<{ id: string; at: number }>(v)));
      const favs = entries
        .filter((e): e is { id: string; at: number } => e !== null && typeof e.id === 'string')
        .sort((a, b) => b.at - a.at)
        .map((e) => e.id);
      const cond = await open<{ q: string }>(data?.cond);
      return { favs: [...new Set(favs)], cond: cond && typeof cond.q === 'string' ? cond.q : null };
    },

    async setFav(id, on) {
      const key = (await digest(`fav:${id}:`)).slice(0, 24);
      await put(`/favs/${key}`, on ? await seal({ id, at: Date.now() }) : null);
    },

    async saveCond(query) {
      await put('/cond', await seal({ q: query, at: Date.now() }));
    },
  };
}

// ---- アプリ全体で使う 1 つのボード ----

let client: BoardClient | null = null;
let initial: BoardState | null = null;

/** いま使っている共有ボード。使えない環境（保存先が未設定・鍵が無いなど）では null。 */
export const board = () => client;
/** 起動時に読み込めたボードの内容。読み込めなかった場合は null。 */
export const initialBoard = () => initial;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);
}

/** 起動時に 1 回だけ呼ぶ。鍵があり保存先が設定されていれば、共有ボードにつないで内容を読み込む。 */
export async function initBoard(key: string | null): Promise<void> {
  // 暗号化の機能は https か localhost でしか使えない
  if (!BOARD_DB_URL || !key || typeof crypto === 'undefined' || !crypto.subtle) return;
  try {
    client = await createBoard(BOARD_DB_URL, key);
    initial = await withTimeout(client.load(), 5000);
  } catch {
    // つながらなくても画面は出す。お気に入りの変更は、その場で保存を試みる
  }
}
