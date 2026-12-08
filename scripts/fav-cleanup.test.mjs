import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBoard } from '../src/lib/board.ts';
import { KEY_A, URL_BASE, fakeDatabase } from '../src/lib/fake-db.ts';
import { favoriteBoard, findEndedFavorites, judge, listingPage, MAX_REMOVALS, removeEndedFavorites } from './fav-cleanup.mjs';
import { createClient } from './suumo/client.mjs';

const ok = (text) => ({ status: 200, location: null, text });
const moved = (location) => ({ status: 301, location, text: '' });
const SUUMO_OPEN = '<table class="property_view_table"><tr><th>賃料</th><td>15万円</td></tr></table>';

describe('掲載が終わったかの判断', () => {
  it('物件 ID から、掲載元のページが分かる', () => {
    expect(listingPage('s000100000001')).toMatchObject({ source: 'SUUMO', origin: 'https://suumo.jp', path: '/chintai/jnc_000100000001/' });
    expect(listingPage('b70000001101').path).toBe('/hebel-rooms/search/detail/?clientcorp_room_cd=B70000001101');
    expect(listingPage('e300000000000001000001').path).toBe('/detail/300000000000001000001/');
    expect(listingPage('pST700001_3').path).toBe('/rentDetail/ST700001_3.html');
    expect(listingPage('r4X100001').path).toBe('/rent/bkdetail/4X100001/');
    // D-ROOM・ハウスメイトは ID からページが分からない
    expect(listingPage('d7000001')).toBeNull();
    expect(listingPage('h7000001')).toBeNull();
  });

  it('SUUMO: 別のページへの転送と 404 は終わり、部屋の表があれば募集中', () => {
    const page = listingPage('s000100000001');
    expect(judge(page, moved('http://suumo.jp/library/tf_13/sc_13110/to_1/'))).toMatchObject({ state: 'ended' });
    expect(judge(page, { status: 404, location: null, text: '' })).toMatchObject({ state: 'ended' });
    expect(judge(page, ok(SUUMO_OPEN))).toEqual({ state: 'open' });
    // 同じページへの転送（末尾の / の付け外しなど）や、部屋の表が無いページは判断しない
    expect(judge(page, moved('/chintai/jnc_000100000001'))).toMatchObject({ state: 'unknown' });
    expect(judge(page, ok('<html>メンテナンス中</html>'))).toMatchObject({ state: 'unknown' });
  });

  it('ほかのサイト: 部屋のデータが無いページは終わり。転送は判断しない', () => {
    const page = listingPage('r4X100001');
    expect(judge(page, ok('<html><script id="__NUXT_DATA__" type="application/json">[{"data":1},{}]</script></html>'))).toMatchObject({ state: 'ended' });
    expect(judge(page, moved('/rent/'))).toMatchObject({ state: 'unknown' });
    expect(judge(page, ok('<html>壊れたページ</html>'))).toMatchObject({ state: 'unknown' });
  });

  it('調べるのは、物件データに無いお気に入りだけ（別名で引ける部屋は調べない）', async () => {
    const peek = vi.fn(async (origin, path) => (path.includes('000100000002') ? moved('/library/x/') : path.includes('000100000003') ? ok(SUUMO_OPEN) : { status: 500, location: null, text: '' }));
    const properties = [{ id: 's000100000001' }, { id: 'd7000001', aliases: ['s000100000009'] }];
    const result = await findEndedFavorites({ favs: ['s000100000001', 's000100000009', 's000100000002', 's000100000003', 's000100000004', 'd7000002'], properties, peek });
    expect(result.ended.map((e) => e.id)).toEqual(['s000100000002']);
    expect(result.open).toEqual(['s000100000003']);
    expect(result.unknown.map((u) => u.id)).toEqual(['s000100000004', 'd7000002']);
    expect(peek).toHaveBeenCalledTimes(3);
  });
});

describe('お気に入りから外す', () => {
  const setup = async (ids) => {
    const db = fakeDatabase();
    const app = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    for (const id of ids) await app.setFav(id, true);
    const board = await favoriteBoard({ dbUrl: URL_BASE, keyB64: KEY_A, fetchFn: db.fetchFn });
    return { db, app, board };
  };

  it('アプリと同じ場所のお気に入りを読み、掲載が終わったものだけを外して記録する', async () => {
    const { app, board } = await setup(['s000100000001', 's000100000002', 's000100000003']);
    expect((await board.list()).sort()).toEqual(['s000100000001', 's000100000002', 's000100000003']);
    const writes = [];
    vi.stubGlobal('fetch', undefined);
    const log = [];
    const removed = await removeEndedFavorites({
      board: { ...board, remove: async (id) => (writes.push(id), board.remove(id)) },
      properties: [{ id: 's000100000001' }],
      peek: async (_o, path) => (path.includes('000100000002') ? moved('/library/x/') : ok(SUUMO_OPEN)),
      log: (l) => log.push(l),
      now: new Date('2026-12-09T07:00:00Z'),
    });
    expect(removed).toEqual([expect.objectContaining({ id: 's000100000002', source: 'SUUMO', at: '2026-12-09T07:00:00.000Z' })]);
    expect(writes).toEqual(['s000100000002']);
    // アプリから見ても外れている
    expect((await app.load()).favs.sort()).toEqual(['s000100000001', 's000100000003']);
    expect(log.join('\n')).toContain('データに無い 2 件を掲載元で調べました（掲載終了 1 件、募集中 1 件、判断できず 0 件）');
  });

  it('一度にたくさん「終わった」と出たら、外さずに知らせる', async () => {
    const ids = Array.from({ length: MAX_REMOVALS + 1 }, (_, i) => `s00010000010${i}`);
    const { app, board } = await setup(ids);
    const log = [];
    const removed = await removeEndedFavorites({ board, properties: [], peek: async () => moved('/library/x/'), log: (l) => log.push(l) });
    expect(removed).toEqual([]);
    expect((await app.load()).favs).toHaveLength(MAX_REMOVALS + 1);
    expect(log.join('\n')).toContain('外しません');
  });

  it('データに無いお気に入りが無ければ、何も読まない', async () => {
    const { board } = await setup(['s000100000001']);
    const peek = vi.fn();
    expect(await removeEndedFavorites({ board, properties: [{ id: 's000100000001' }], peek, log: () => {} })).toEqual([]);
    expect(peek).not.toHaveBeenCalled();
  });
});

describe('転送を追わずに読む', () => {
  afterEach(() => vi.unstubAllGlobals());
  const respond = (status, body = '', location = null) => ({ status, ok: status >= 200 && status < 300, headers: { get: (k) => (k === 'location' ? location : null) }, text: async () => body });

  it('robots.txt を守り、転送はそのまま返す。アクセスを断られたら止める', async () => {
    const seen = [];
    vi.stubGlobal('fetch', async (url, init) => {
      seen.push([url, init.redirect]);
      if (url.endsWith('/robots.txt')) return respond(200, 'User-agent: *\nDisallow: /private/');
      if (url.includes('/gone/')) return respond(301, '', '/library/1/');
      if (url.includes('/blocked/')) return respond(403);
      return respond(200, 'ok');
    });
    const client = createClient({ origin: 'https://site.example', site: 'テスト', delayMs: 0, retryDelayMs: 0 });
    await expect(client.peek('/gone/1/')).resolves.toEqual({ status: 301, location: '/library/1/', text: '' });
    await expect(client.peek('/room/1/')).resolves.toEqual({ status: 200, location: null, text: 'ok' });
    await expect(client.peek('/private/1/')).rejects.toThrow('robots.txt');
    await expect(client.peek('/blocked/1/')).rejects.toThrow('アクセスを拒否');
    expect(seen.filter(([u]) => !u.endsWith('robots.txt')).every(([, r]) => r === 'manual')).toBe(true);
  });
});
