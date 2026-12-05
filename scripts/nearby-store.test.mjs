import { expect, it, vi } from 'vitest';
import { boardVault } from '../src/lib/board';
import { collect, readFavs } from './nearby-collect.mjs';
import { isFresh, nearbyStore, STALE_MS, toSaved } from './nearby-store.mjs';

// テスト用の鍵（32バイト）。本物のボードには触れない。
const keyB64 = Buffer.alloc(32, 7).toString('base64url');
const dbUrl = 'https://example.test/db';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

/** Realtime Database の代わり（PUT した値を、同じ URL の GET で返す） */
function fakeDb() {
  const data = new Map();
  const fetchFn = vi.fn(async (url, init) => {
    if (init?.method === 'PUT') {
      data.set(url, JSON.parse(init.body));
      return json(null);
    }
    return json(data.get(url) ?? null);
  });
  return { data, fetchFn };
}

const found = {
  place: '東京都墨田区錦糸一丁目', radius: 800, lines: [], concerns: '周辺の気になりうる施設：なし',
  groups: [{ label: 'スーパー', places: [{ name: 'まいばすけっと', meters: 50, hours: '', lat: 35.7, lng: 139.81 }] }],
};

it('ブラウザの共有ボードと同じ暗号で保存し、AI評価と同じ場所に別のハッシュで置く', async () => {
  const { data, fetchFn } = fakeDb();
  const store = await nearbyStore({ dbUrl, keyB64, fetchFn });
  const saved = toSaved('s123', '東京都墨田区錦糸1', found);
  await store.put(saved);
  expect(await store.load('s123')).toEqual(saved);
  expect(await store.load('s999')).toBeNull();

  const [[url, value]] = [...data];
  const vault = await boardVault(keyB64);
  expect(url).toBe(`${dbUrl}/reviews/${vault.id}/saved/${(await vault.digest('nearby:s123:')).slice(0, 24)}.json`);
  expect(await vault.open(value)).toEqual(saved);
});

it('住所が変わったときと、30日より古いときは調べ直す', () => {
  const saved = toSaved('s1', '東京都墨田区錦糸1', found, new Date('2026-12-01T00:00:00Z'));
  const at = Date.parse('2026-12-01T00:00:00Z');
  expect(isFresh(saved, '東京都墨田区錦糸1', at + 1000)).toBe(true);
  expect(isFresh(saved, '東京都墨田区錦糸2', at + 1000)).toBe(false);
  expect(isFresh(saved, '東京都墨田区錦糸1', at + STALE_MS + 1)).toBe(false);
  expect(isFresh(null, '東京都墨田区錦糸1')).toBe(false);
});

it('お気に入りのうち、まだ調べていない部屋だけを調べて保存する', async () => {
  const { data, fetchFn } = fakeDb();
  const store = await nearbyStore({ dbUrl, keyB64, fetchFn });
  const vault = await boardVault(keyB64);
  // 共有ボードのお気に入り（s1 は別名 d1 でも入っている。s4 は募集が終わって一覧に無い）
  data.set(`${dbUrl}/boards/${vault.id}/favs.json`, Object.fromEntries(await Promise.all(
    ['s1', 'd1', 's2', 's3', 's4'].map(async (id, i) => [String(i), await vault.seal({ id, at: i })]))));
  expect(await readFavs(store, dbUrl, fetchFn)).toEqual(['s1', 'd1', 's2', 's3', 's4']);

  await store.put(toSaved('s2', '東京都墨田区錦糸2', found));
  const rooms = [
    { id: 's1', aliases: ['d1'], name: 'A', address: '東京都墨田区錦糸1' },
    { id: 's2', name: 'B', address: '東京都墨田区錦糸2' },
    { id: 's3', name: 'C', address: '東京都墨田区錦糸3' },
  ];
  const nearby = vi.fn(async (address) => (address.endsWith('3') ? null : found));
  const result = await collect({ favs: await readFavs(store, dbUrl, fetchFn), rooms, store, nearby });
  expect(result).toEqual({ saved: ['s1'], kept: ['s2'], failed: ['s3'], missing: ['s4'] });
  expect(nearby.mock.calls).toEqual([['東京都墨田区錦糸1'], ['東京都墨田区錦糸3']]);
  expect((await store.load('s1'))?.groups).toEqual(found.groups);
});
