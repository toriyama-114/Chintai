import { describe, expect, it } from 'vitest';
import { decryptJson } from '../src/data/remote.ts';
import { encryptJson, newKey } from './crypto.mjs';
import { pagesUrl } from './publish-data.mjs';

const toArrayBuffer = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

describe('物件データの暗号化', () => {
  const data = { source: 'suumo', properties: [{ id: 's1', name: 'テスト物件', rent: 150000 }] };

  it('暗号化したデータを、同じ鍵でブラウザ側の処理が復号できる', async () => {
    const key = newKey();
    const encrypted = encryptJson(data, key);
    expect(await decryptJson(toArrayBuffer(encrypted), key)).toEqual(data);
  });

  it('暗号化後のデータに元の文字列が残らない', () => {
    const encrypted = encryptJson(data, newKey());
    expect(encrypted.toString('utf8')).not.toContain('テスト物件');
    expect(encrypted.toString('latin1')).not.toContain('suumo');
  });

  it('鍵が違えば復号できない', async () => {
    const encrypted = encryptJson(data, newKey());
    await expect(decryptJson(toArrayBuffer(encrypted), newKey())).rejects.toThrow();
  });

  it('途中で書き換えられたデータは復号できない', async () => {
    const key = newKey();
    const encrypted = encryptJson(data, key);
    encrypted[encrypted.length - 20] ^= 1;
    await expect(decryptJson(toArrayBuffer(encrypted), key)).rejects.toThrow();
  });

  it('暗号化データでないものは受け付けない', async () => {
    await expect(decryptJson(toArrayBuffer(Buffer.from('<html>not found</html>')), newKey())).rejects.toThrow();
  });

  it('毎回違う鍵・違う暗号文になる', () => {
    const key = newKey();
    expect(newKey()).not.toBe(key);
    expect(encryptJson(data, key).equals(encryptJson(data, key))).toBe(false);
  });
});

describe('公開サイトの URL', () => {
  it('GitHub のリモート URL から求める', () => {
    expect(pagesUrl('https://github.com/Example-User/Rooms.git')).toBe('https://example-user.github.io/Rooms/');
    expect(pagesUrl('git@github.com:example-user/rooms.git')).toBe('https://example-user.github.io/rooms/');
    expect(pagesUrl('https://github.com/example-user/rooms')).toBe('https://example-user.github.io/rooms/');
  });

  it('GitHub 以外のリモートは扱わない', () => {
    expect(() => pagesUrl('https://example.com/a/b.git')).toThrow();
  });
});
