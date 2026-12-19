// 共有ボード: お気に入り・内見予定と検索条件を Firebase Realtime Database に保存し、鍵を持つ端末のあいだで共有する。
//
// - どのボードを使うかは鍵から決まる（鍵付きリンクを開いた端末は、自動的に同じボードを見る）。
// - 保存する値は鍵で暗号化し、お気に入りの物件 ID も鍵と混ぜたハッシュにする。
//   データベース側には、誰のどんな条件・どの物件かは分からない。
// - お気に入りと内見予定は 1 件ずつ別の場所に書くので、ふたりが同時に追加しても上書きし合わない。
//
// データベース上の形:
//   /boards/<ボードID>/favs/<物件IDのハッシュ> = 暗号化した { id, at }
//   /boards/<ボードID>/visits/<物件IDのハッシュ> = 暗号化した { id, at }（内見予定。お気に入りとは別の印）
//   /boards/<ボードID>/cond                    = 暗号化した { q, at }（q は URL のクエリ文字列）
//   /boards/<ボードID>/hist/<履歴ID>           = 暗号化した { q, at }（その時刻に保存された検索条件）
//   /boards/<ボードID>/saved/<ID>              = 暗号化した { name, q, at }（名前を付けて保存した検索条件。自分で消すまで残る）
//   /boards/<ボードID>/checks/<物件IDのハッシュ> = 暗号化した { id, name, f }（内見チェック。中身の決まりは lib/checks.ts）
import { BOARD_DB_URL } from '../board-config';
import { fromBase64Url } from '../data/remote';

/** 検索条件の履歴 1 件 */
export interface HistEntry {
  id: string;
  /** その時点の検索条件（URL のクエリ文字列） */
  q: string;
  /** 保存された時刻（ミリ秒） */
  at: number;
}

/** 名前を付けて保存した検索条件 */
export interface SavedCond {
  id: string;
  name: string;
  /** 検索条件（URL のクエリ文字列） */
  q: string;
  /** 保存した時刻（ミリ秒） */
  at: number;
}

/**
 * 内見チェック 1 部屋分。項目ごとに「値と、変えた時刻」を持つ（ふたりが別の項目を同時に変えても、項目ごとに新しいほうを残せる）。
 * どんな項目があるかは lib/checks.ts が決める。ここでは形だけを確かめる。
 */
export interface BoardCheck {
  /** 物件名の控え */
  name: string;
  f: Record<string, [value: unknown, at: number]>;
}

function asCheck(e: { id?: unknown; name?: unknown; f?: unknown } | null): { id: string; doc: BoardCheck } | null {
  if (!e || typeof e.id !== 'string' || !e.f || typeof e.f !== 'object') return null;
  const f: BoardCheck['f'] = {};
  for (const [field, pair] of Object.entries(e.f as Record<string, unknown>)) {
    if (Array.isArray(pair) && pair.length === 2 && typeof pair[1] === 'number') f[field] = [pair[0], pair[1]];
  }
  return { id: e.id, doc: { name: typeof e.name === 'string' ? e.name : '', f } };
}

export interface BoardState {
  /** お気に入りの物件 ID（新しく追加した順） */
  favs: string[];
  /** 内見予定の物件 ID（新しく付けた順） */
  visits: string[];
  /** 最後に保存された検索条件（URL のクエリ文字列）。まだ無ければ null */
  cond: string | null;
  /** cond が保存された時刻。無ければ null */
  condAt: number | null;
  /** 検索条件の履歴（新しい順） */
  hist: HistEntry[];
  /** 名前を付けて保存した検索条件（新しく保存した順） */
  saved: SavedCond[];
  /** 内見チェック（物件 ID → その部屋のチェック） */
  checks: Record<string, BoardCheck>;
}

export interface BoardClient {
  load(): Promise<BoardState>;
  setFav(id: string, on: boolean): Promise<void>;
  setVisit(id: string, on: boolean): Promise<void>;
  saveCond(query: string, at?: number): Promise<void>;
  saveHist(id: string, query: string, at: number): Promise<void>;
  removeHist(id: string): Promise<void>;
  putSaved(entry: SavedCond): Promise<void>;
  removeSaved(id: string): Promise<void>;
  /** その部屋の内見チェックだけを読む（保存の直前に、最新を確かめるため）。無ければ null */
  getCheck(id: string): Promise<BoardCheck | null>;
  /** 内見チェックを保存する。null なら消す */
  putCheck(id: string, doc: BoardCheck | null): Promise<void>;
}

const HIST_ID = /^[0-9a-z]{20}$/;

/**
 * 履歴の ID（20 桁の英数字）。先頭 9 桁が時刻なので、ID の順 = 時刻の順になる。
 * tail を指定すると、同じ時刻・同じ tail なら同じ ID になる（2 台が同じ内容を同時に書いても 1 件で済む）。
 */
export function histId(at: number, tail?: string): string {
  const time = Math.max(0, Math.floor(at)).toString(36).padStart(9, '0').slice(-9);
  const rest =
    tail ??
    Array.from(crypto.getRandomValues(new Uint8Array(11)), (b) => (b % 36).toString(36)).join('');
  return time + rest.padStart(11, '0').slice(-11);
}

/**
 * 保存用に、クエリ文字列の % エンコードを外す（日本語の駅名などが 1/3 の長さになる）。
 * 読むときは URLSearchParams に通すので、どちらの形でも同じ条件として扱える。
 */
function pack(query: string): string {
  const plain = [...new URLSearchParams(query)].map(([k, v]) => `${k}=${v}`).join('&');
  // 記号を含む値など、外すと元に戻せなくなる場合はそのまま保存する
  return unpack(plain) === unpack(query) ? plain : query;
}

/** 読み込んだクエリ文字列を、比較できる決まった形（% エンコードした形）にそろえる */
function unpack(q: string): string {
  return new URLSearchParams(q).toString();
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

// 大きな値（AI評価は数十KB）でも引数の数の上限に当たらないよう、少しずつ文字にする
function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x2000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x2000));
  return btoa(binary);
}
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/**
 * 鍵から決まるもの一式: ボードID・暗号化（seal）・復号（open）・鍵と混ぜたハッシュ（digest）。
 * 共有ボードと、AI評価の保存先（review-cloud.ts）の両方で使う。
 */
export async function boardVault(keyB64: string) {
  const raw = fromBase64Url(keyB64);
  const aes = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const digest = async (label: string) => hex(await crypto.subtle.digest('SHA-256', concat(text.encode(label), raw)));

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

  return { id: (await digest('board:')).slice(0, 32), digest, seal, open };
}

export async function createBoard(dbUrl: string, keyB64: string, fetchFn: FetchFn = fetch): Promise<BoardClient> {
  const { id, digest, seal, open } = await boardVault(keyB64);
  const base = `${dbUrl.replace(/\/+$/, '')}/boards/${id}`;

  // 値の削除は「null を書き込む」で行う（Realtime Database では null の書き込みが削除になる）
  async function put(path: string, value: string | null) {
    // keepalive: 再読み込みやタブを閉じる直前に始めた保存も、最後まで送られるようにする
    const res = await fetchFn(`${base}${path}.json`, { method: 'PUT', body: JSON.stringify(value), keepalive: true });
    if (!res.ok) throw new Error(`board write failed: ${res.status}`);
  }

  const checkKey = async (id: string) => (await digest(`check:${id}:`)).slice(0, 24);

  return {
    async load() {
      const res = await fetchFn(`${base}.json`);
      if (!res.ok) throw new Error(`board read failed: ${res.status}`);
      const data = (await res.json()) as {
        favs?: Record<string, unknown>;
        visits?: Record<string, unknown>;
        cond?: unknown;
        hist?: Record<string, unknown>;
        saved?: Record<string, unknown>;
        checks?: Record<string, unknown>;
      } | null;
      // 物件 ID のリスト（お気に入り・内見予定）。新しく付けた順
      const roomIds = async (list: Record<string, unknown> | undefined) => {
        const entries = await Promise.all(Object.values(list ?? {}).map((v) => open<{ id: string; at: number }>(v)));
        const ids = entries
          .filter((e): e is { id: string; at: number } => e !== null && typeof e.id === 'string')
          .sort((a, b) => b.at - a.at)
          .map((e) => e.id);
        return [...new Set(ids)];
      };
      const favs = await roomIds(data?.favs);
      const visits = await roomIds(data?.visits);
      const cond = await open<{ q: string; at?: number }>(data?.cond);
      const hasCond = cond !== null && typeof cond.q === 'string';
      const hist = (
        await Promise.all(
          Object.entries(data?.hist ?? {}).map(async ([id, v]) => {
            const e = await open<{ q: string; at: number }>(v);
            return e && typeof e.q === 'string' && typeof e.at === 'number' ? { id, q: unpack(e.q), at: e.at } : null;
          }),
        )
      )
        .filter((e): e is HistEntry => e !== null)
        .sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));
      const saved = (
        await Promise.all(
          Object.entries(data?.saved ?? {}).map(async ([id, v]) => {
            const e = await open<{ name: string; q: string; at: number }>(v);
            return e && typeof e.name === 'string' && typeof e.q === 'string' && typeof e.at === 'number'
              ? { id, name: e.name, q: unpack(e.q), at: e.at }
              : null;
          }),
        )
      )
        .filter((e): e is SavedCond => e !== null)
        .sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));
      const checks: Record<string, BoardCheck> = {};
      for (const v of Object.values(data?.checks ?? {})) {
        const entry = asCheck(await open(v));
        if (entry) checks[entry.id] = entry.doc;
      }
      return {
        favs,
        visits,
        cond: hasCond ? unpack(cond.q) : null,
        condAt: hasCond && typeof cond.at === 'number' ? cond.at : null,
        hist,
        saved,
        checks,
      };
    },

    async setFav(id, on) {
      const key = (await digest(`fav:${id}:`)).slice(0, 24);
      await put(`/favs/${key}`, on ? await seal({ id, at: Date.now() }) : null);
    },

    async setVisit(id, on) {
      const key = (await digest(`visit:${id}:`)).slice(0, 24);
      await put(`/visits/${key}`, on ? await seal({ id, at: Date.now() }) : null);
    },

    async saveCond(query, at = Date.now()) {
      await put('/cond', await seal({ q: pack(query), at }));
    },

    async saveHist(id, query, at) {
      if (!HIST_ID.test(id)) throw new Error('bad history id');
      await put(`/hist/${id}`, await seal({ q: pack(query), at }));
    },

    async removeHist(id) {
      if (!HIST_ID.test(id)) throw new Error('bad history id');
      await put(`/hist/${id}`, null);
    },

    async putSaved({ id, name, q, at }) {
      if (!HIST_ID.test(id)) throw new Error('bad saved id');
      await put(`/saved/${id}`, await seal({ name, q: pack(q), at }));
    },

    async removeSaved(id) {
      if (!HIST_ID.test(id)) throw new Error('bad saved id');
      await put(`/saved/${id}`, null);
    },

    async getCheck(id) {
      const res = await fetchFn(`${base}/checks/${await checkKey(id)}.json`);
      if (!res.ok) throw new Error(`board read failed: ${res.status}`);
      const entry = asCheck(await open(await res.json()));
      return entry && entry.id === id ? entry.doc : null;
    },

    async putCheck(id, doc) {
      await put(`/checks/${await checkKey(id)}`, doc ? await seal({ id, name: doc.name, f: doc.f }) : null);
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
