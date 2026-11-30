import { describe, expect, it } from 'vitest';
import { fromRaw } from '../src/data/dataset.ts';
import { decryptJson } from '../src/data/remote.ts';
import { compactDataset } from './compact.mjs';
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

describe('アップロード用にデータを小さくする', () => {
  const full = {
    id: 's000111310264',
    source: 'suumo',
    url: 'https://suumo.jp/chintai/jnc_000111310264/',
    name: 'テスト物件',
    room: '',
    ward: '目黒区',
    address: '東京都目黒区架空町1',
    access: [{ line: '東急東横線', station: '祐天寺', walk: 6 }],
    rent: 150000,
    fee: 8000,
    deposit: 150000,
    keyMoney: 0,
    layout: '1LDK',
    layoutLabel: '1LDK',
    area: 40,
    age: 8,
    type: 'mansion',
    structure: null,
    floor: 3,
    floors: 5,
    direction: null,
    twoOk: null,
    features: ['f2', 'nokey'],
    firstSeen: '2026-11-30',
    plan: 'https://img01.suumo.com/front/gazo/fr/bukken/045/100538676045/100538676045_co.jpg',
    image: 'https://img01.suumo.com/front/gazo/fr/bukken/862/100507098862/100507098862_gw.jpg',
  };
  const meta = { source: 'suumo', updatedAt: '2026-11-30T00:00:00.000Z', areas: [], conditions: { features: [] } };
  const restore = (properties) => fromRaw({ ...meta, properties }, Date.parse('2026-11-30T12:00:00.000Z')).properties;

  it('小さくしたデータからでも、アプリ側で同じ物件に戻る', () => {
    const detailed = { ...full, id: 's000111310265', url: 'https://suumo.jp/chintai/jnc_000111310265/', structure: '鉄筋コン', direction: '南', twoOk: false };
    const compact = compactDataset({ ...meta, properties: [full, detailed] });
    expect(restore(compact.properties)).toEqual(restore([full, detailed]));
  });

  it('作り直せる項目は持たない', () => {
    const [p] = compactDataset({ ...meta, properties: [full] }).properties;
    expect(p).not.toHaveProperty('url');
    expect(p).not.toHaveProperty('source');
    expect(p).not.toHaveProperty('room');
    expect(p).not.toHaveProperty('twoOk');
    expect(p.plan).toBe('100538676045_co');
    expect(p.image).toBe('100507098862_gw');
    expect(JSON.stringify(p).length).toBeLessThan(JSON.stringify(full).length * 0.7);
  });

  it('決まった形でない URL はそのまま残す', () => {
    const odd = { ...full, url: 'https://example.com/other', plan: 'https://example.com/a.jpg', image: null };
    const [p] = compactDataset({ ...meta, properties: [odd] }).properties;
    expect(p.url).toBe('https://example.com/other');
    expect(p.plan).toBe('https://example.com/a.jpg');
    const [back] = restore([p]);
    expect(back.url).toBe('https://example.com/other');
    expect(back.plan).toBe('https://example.com/a.jpg');
    expect(back.image).toBeNull();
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
