import { describe, expect, it } from 'vitest';
import { createBoard, histId } from './board';
import { KEY_A, KEY_B, URL_BASE, fakeDatabase } from './fake-db';

describe('共有ボード', () => {
  it('同じ鍵を持つ 2 台のあいだで、お気に入りと検索条件が共有される', async () => {
    const db = fakeDatabase();
    const mine = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    const partner = await createBoard(URL_BASE, KEY_A, db.fetchFn);

    expect(await partner.load()).toEqual({ favs: [], visits: [], cond: null, condAt: null, hist: [], saved: [], checks: {} });

    await mine.setFav('s000000000101', true);
    await new Promise((r) => setTimeout(r, 5));
    await partner.setFav('s000000000202', true);
    await mine.saveCond('c1=八丁堀~60&rh=18');

    // 新しく追加したものが先頭
    expect(await partner.load()).toMatchObject({ favs: ['s000000000202', 's000000000101'], cond: new URLSearchParams('c1=八丁堀~60&rh=18').toString() });

    await partner.setFav('s000000000101', false);
    expect((await mine.load()).favs).toEqual(['s000000000202']);
  });

  it('内見予定はお気に入りとは別に保存され、2 台で共有される', async () => {
    const db = fakeDatabase();
    const mine = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    const partner = await createBoard(URL_BASE, KEY_A, db.fetchFn);

    await mine.setFav('s1', true);
    await mine.setVisit('s1', true);
    await new Promise((r) => setTimeout(r, 5));
    // お気に入りに入れていない部屋にも付けられる
    await partner.setVisit('s2', true);
    expect(await mine.load()).toMatchObject({ favs: ['s1'], visits: ['s2', 's1'] });

    // 内見予定を外しても、お気に入りはそのまま（逆も同じ）
    await partner.setVisit('s1', false);
    await partner.setFav('s2', true);
    expect(await mine.load()).toMatchObject({ favs: ['s2', 's1'], visits: ['s2'] });

    // パスは /boards/<32 桁>/visits/<24 桁> の形で、物件 ID は読める形では残らない
    expect(db.writes()).toContainEqual(expect.stringMatching(/^PUT \/boards\/[0-9a-f]{32}\/visits\/[0-9a-f]{24}$/));
    expect(JSON.stringify(db.root)).not.toContain('s2');
  });

  it('ふたりが同時に別の物件を追加しても、どちらも残る', async () => {
    const db = fakeDatabase();
    const mine = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    const partner = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    await Promise.all([mine.setFav('s1', true), partner.setFav('s2', true), mine.setFav('s3', true)]);
    expect((await mine.load()).favs.sort()).toEqual(['s1', 's2', 's3']);
  });

  it('鍵が違えば別のボードになり、互いの内容は見えない', async () => {
    const db = fakeDatabase();
    const mine = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    const other = await createBoard(URL_BASE, KEY_B, db.fetchFn);
    await mine.setFav('s1', true);
    await mine.saveCond('rh=18');
    expect(await other.load()).toEqual({ favs: [], visits: [], cond: null, condAt: null, hist: [], saved: [], checks: {} });
    expect(Object.keys(db.root.boards as object)).toHaveLength(1);
  });

  it('保存先には、物件 ID も検索条件も読める形では残らない', async () => {
    const db = fakeDatabase();
    const board = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    await board.setFav('s000000000101', true);
    await board.saveCond('c1=八丁堀~60');
    const stored = JSON.stringify(db.root) + db.requests.join('\n');
    expect(stored).not.toContain('s000000000101');
    expect(stored).not.toContain('八丁堀');
    expect(stored).not.toContain(KEY_A);
    // パスは /boards/<32 桁>/favs/<24 桁> の形（データベースのルールで許可している形）
    expect(db.requests[0]).toMatch(/^PUT \/boards\/[0-9a-f]{32}\/favs\/[0-9a-f]{24}$/);
    expect(db.requests[1]).toMatch(/^PUT \/boards\/[0-9a-f]{32}\/cond$/);
  });

  it('別の鍵で書かれた値や壊れた値が混ざっていても、読める分だけ返す', async () => {
    const db = fakeDatabase();
    const board = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    await board.setFav('s1', true);
    const boards = db.root.boards as Record<string, { favs: Record<string, unknown>; cond?: unknown }>;
    const id = Object.keys(boards)[0];
    boards[id].favs.broken = 'not-a-valid-value';
    boards[id].favs.number = 12345;
    boards[id].cond = 'also-broken';
    expect(await board.load()).toEqual({ favs: ['s1'], visits: [], cond: null, condAt: null, hist: [], saved: [], checks: {} });
  });

  it('保存先がエラーを返したら例外にする', async () => {
    const failing = async () => ({ ok: false, status: 401, json: async () => ({ error: 'Permission denied' }) });
    const board = await createBoard(URL_BASE, KEY_A, failing);
    await expect(board.load()).rejects.toThrow();
    await expect(board.setFav('s1', true)).rejects.toThrow();
  });

  it('検索条件は、% エンコードした形でも外した形でも同じ条件として読める', async () => {
    const db = fakeDatabase();
    const board = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    const encoded = new URLSearchParams({ c1: '八丁堀~60', st: '葛西.西葛西', rh: '18' }).toString();
    await board.saveCond(encoded, 1000);
    expect(await board.load()).toMatchObject({ cond: encoded, condAt: 1000 });
    await board.saveCond('c1=八丁堀~60&st=葛西.西葛西&rh=18', 2000);
    expect(await board.load()).toMatchObject({ cond: encoded, condAt: 2000 });
  });

  it('駅を 150 駅選んだ条件でも、保存できる大きさに収まる', async () => {
    const db = fakeDatabase();
    const board = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    const stations = Array.from({ length: 150 }, (_, i) => `新御茶ノ水${i}`).join('.');
    const query = new URLSearchParams({ st: stations, ar: '千代田区.中央区.港区', rh: '25' }).toString();
    await board.saveCond(query);
    await board.saveHist(histId(Date.now()), query, Date.now());
    const state = await board.load();
    expect(state.cond).toBe(query);
    expect(state.hist[0].q).toBe(query);
  });

  it('条件の履歴は新しい順に読め、消すこともできる', async () => {
    const db = fakeDatabase();
    const mine = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    const partner = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    const a = histId(1000);
    const b = histId(2000);
    await mine.saveHist(a, 'rh=18', 1000);
    await partner.saveHist(b, 'rh=20', 2000);
    expect((await mine.load()).hist).toEqual([
      { id: b, q: 'rh=20', at: 2000 },
      { id: a, q: 'rh=18', at: 1000 },
    ]);
    await partner.removeHist(a);
    expect((await mine.load()).hist.map((e) => e.id)).toEqual([b]);
    // 履歴の中身も、保存先には読める形で残らない
    expect(JSON.stringify(db.root)).not.toContain('rh=20');
    expect(db.requests.filter((r) => r.includes('/hist/')).every((r) => /^PUT \/boards\/[0-9a-f]{32}\/hist\/[0-9a-z]{20}$/.test(r))).toBe(true);
  });
});

describe('保存した条件', () => {
  it('名前を付けて保存した条件は、同じ鍵の端末から読めて、消すまで残る', async () => {
    const db = fakeDatabase();
    const mine = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    const partner = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    const a = { id: histId(1000), name: '茅場町・2LDK', q: 'c1=茅場町&ly=2ldk', at: 1000 };
    const b = { id: histId(2000), name: '江戸川区', q: 'ar=江戸川区', at: 2000 };
    await mine.putSaved(a);
    await partner.putSaved(b);

    const loaded = await partner.load();
    expect(loaded.saved.map((e) => e.name)).toEqual(['江戸川区', '茅場町・2LDK']);
    expect(loaded.saved[1].q).toBe(new URLSearchParams(a.q).toString());
    // 履歴とは別に保存される
    expect(loaded.hist).toEqual([]);

    await mine.removeSaved(b.id);
    expect((await partner.load()).saved.map((e) => e.name)).toEqual(['茅場町・2LDK']);
  });
});
