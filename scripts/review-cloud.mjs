// 自宅の PC 側: AI評価をクラウド（Firebase）に保存する。鍵付きリンクを開いた端末から読めるようになる。
//
// - 保存する値は、共有ボードと同じ鍵（data.key）で暗号化する。データベース側からは内容が分からない。
// - データベース上の形と、ブラウザ側の読み書きは src/lib/review-cloud.ts にある。暗号の形はそちらと合わせること。
import { webcrypto } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const { subtle } = webcrypto;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export async function cloudStore({ dbUrl, keyB64, fetchFn = fetch }) {
  const raw = Buffer.from(keyB64, 'base64url');
  const aes = await subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const digest = async (label) => Buffer.from(await subtle.digest('SHA-256', Buffer.concat([Buffer.from(label), raw]))).toString('hex');
  const boardId = (await digest('board:')).slice(0, 32);
  const base = `${dbUrl.replace(/\/+$/, '')}/reviews/${boardId}`;

  async function seal(value) {
    const iv = webcrypto.getRandomValues(new Uint8Array(12));
    const data = await subtle.encrypt({ name: 'AES-GCM', iv }, aes, Buffer.from(JSON.stringify(value)));
    return Buffer.concat([iv, Buffer.from(data)]).toString('base64');
  }

  return {
    boardId,
    async putSaved(saved) {
      const room = (await digest(`review:${saved.roomId}:`)).slice(0, 24);
      const res = await fetchFn(`${base}/saved/${room}.json`, { method: 'PUT', body: JSON.stringify(await seal(saved)), signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw Object.assign(new Error(`クラウドの保存先が ${res.status} を返しました`), { status: res.status });
    },
  };
}

/** この PC の鍵（data.key）と保存先の設定から、クラウドの保存先を作る。どちらかが無ければ null。 */
export async function defaultCloud() {
  const keyPath = resolve(ROOT, 'data.key');
  if (!existsSync(keyPath)) return null;
  const dbUrl = (await readFile(resolve(ROOT, 'src/board-config.ts'), 'utf8')).match(/BOARD_DB_URL\s*=\s*'([^']+)'/)?.[1];
  if (!dbUrl) return null;
  return cloudStore({ dbUrl, keyB64: (await readFile(keyPath, 'utf8')).trim() });
}
