// リモート閲覧用: 暗号化して GitHub に置いた物件データを、鍵付きリンクで開いたときだけ復号する。
// 鍵は URL の # 以降（サーバーには送られない部分）で受け取り、この端末の localStorage に覚えておく。
// 暗号化する側は scripts/crypto.mjs。

const KEY_STORE = 'futaribeya:key';
const KEY_LINK = /^#k=([A-Za-z0-9_-]{20,})$/;
const MAGIC = 'FB1';

/**
 * すでにこのサイトを開いているタブで鍵付きリンクに移動した場合に備える。
 * その移動は「同じページ内の # の変更」として扱われ再読み込みされないので、鍵を保存してから読み込み直す。
 */
export function watchKeyLinks() {
  window.addEventListener('hashchange', (e) => {
    const m = new URL(e.newURL).hash.match(KEY_LINK);
    if (!m) return;
    try {
      localStorage.setItem(KEY_STORE, m[1]);
    } catch {
      return;
    }
    history.replaceState(history.state, '', location.pathname + location.search);
    location.reload();
  });
}

export function fromBase64Url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 暗号化されたデータを復号して JSON にする。鍵が違う・壊れている場合は例外。 */
export async function decryptJson(data: ArrayBuffer, keyB64: string): Promise<unknown> {
  const bytes = new Uint8Array(data);
  if (new TextDecoder().decode(bytes.subarray(0, 3)) !== MAGIC) throw new Error('unknown format');
  const key = await crypto.subtle.importKey('raw', fromBase64Url(keyB64), 'AES-GCM', false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(3, 15) }, key, bytes.slice(15));
  const json = new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(json).json();
}

/**
 * 鍵を取り出す。URL に #k=… があればそれを保存して URL から消し（以降の共有リンクに鍵が混ざらないように）、
 * 無ければ以前保存した鍵を使う。
 */
export function takeKey(): string | null {
  const m = location.hash.match(KEY_LINK);
  try {
    if (m) {
      localStorage.setItem(KEY_STORE, m[1]);
      history.replaceState(history.state, '', location.pathname + location.search);
      current = m[1];
    } else {
      current = localStorage.getItem(KEY_STORE);
    }
  } catch {
    current = m ? m[1] : null;
  }
  return current;
}

let current: string | null = null;

/** takeKey() で取り出した鍵。無ければ null。 */
export const storedKey = () => current;
