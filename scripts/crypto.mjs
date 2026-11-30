// 物件データの暗号化（リモート閲覧用）。
// 形式: "FB1"(3 バイト) | IV(12 バイト) | AES-256-GCM の暗号文 | 認証タグ(16 バイト)
// 中身は gzip した JSON。復号はブラウザ側（src/data/remote.ts）で行う。
import { createCipheriv, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const MAGIC = Buffer.from('FB1');

/** 新しい鍵（256 ビット）を base64url で返す */
export function newKey() {
  return randomBytes(32).toString('base64url');
}

export function encryptJson(value, keyB64) {
  const key = Buffer.from(keyB64, 'base64url');
  if (key.length !== 32) throw new Error('鍵の長さが正しくありません。');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(gzipSync(JSON.stringify(value))), cipher.final()]);
  return Buffer.concat([MAGIC, iv, body, cipher.getAuthTag()]);
}
