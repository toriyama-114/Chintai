import { describe, expect, it } from 'vitest';
import { createBoard } from './board';

// Firebase Realtime Database の REST API のうち、使っている部分（GET と PUT）だけをまねた保存先
function fakeDatabase() {
  const root: Record<string, unknown> = {};
  const requests: string[] = [];

  const walk = (path: string[], create: boolean) => {
    let node = root as Record<string, unknown>;
    for (const part of path) {
      if (typeof node[part] !== 'object' || node[part] === null) {
        if (!create) return null;
        node[part] = {};
      }
      node = node[part] as Record<string, unknown>;
    }
    return node;
  };

  const fetchFn = async (url: string, init?: { method?: string; body?: string }) => {
    const path = new URL(url).pathname.replace(/\.json$/, '').split('/').filter(Boolean);
    requests.push(`${init?.method ?? 'GET'} /${path.join('/')}`);
    const last = path.pop()!;
    if (init?.method === 'PUT') {
      const value: unknown = JSON.parse(init.body ?? 'null');
      const parent = walk(path, value !== null);
      if (parent) {
        if (value === null) delete parent[last];
        else parent[last] = value;
      }
      return { ok: true, status: 200, json: async () => value };
    }
    const parent = walk(path, false);
    return { ok: true, status: 200, json: async () => parent?.[last] ?? null };
  };

  return { root, requests, fetchFn };
}

const KEY_A = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const KEY_B = 'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8';
const URL_BASE = 'https://example.test';

describe('共有ボード', () => {
  it('同じ鍵を持つ 2 台のあいだで、お気に入りと検索条件が共有される', async () => {
    const db = fakeDatabase();
    const mine = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    const partner = await createBoard(URL_BASE, KEY_A, db.fetchFn);

    expect(await partner.load()).toEqual({ favs: [], cond: null });

    await mine.setFav('s000000000101', true);
    await new Promise((r) => setTimeout(r, 5));
    await partner.setFav('s000000000202', true);
    await mine.saveCond('c1=八丁堀~60&rh=18');

    // 新しく追加したものが先頭
    expect(await partner.load()).toEqual({ favs: ['s000000000202', 's000000000101'], cond: 'c1=八丁堀~60&rh=18' });

    await partner.setFav('s000000000101', false);
    expect((await mine.load()).favs).toEqual(['s000000000202']);
  });

  it('ふたりが同時に別の物件を追加しても、どちらも残る', async () => {
    const db = fakeDatabase();
    const mine = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    const partner = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    await Promise.all([mine.setFav('s1', true), partner.setFav('s2', true), mine.setFav('s3', true)]);
    expect((await mine.load()).favs.sort()).toEqual(['s1', 's2', 's3']);
  });

  it('同じ物件を二重に追加しても 1 件のまま', async () => {
    const db = fakeDatabase();
    const board = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    await board.setFav('s1', true);
    await board.setFav('s1', true);
    expect((await board.load()).favs).toEqual(['s1']);
  });

  it('鍵が違えば別のボードになり、互いの内容は見えない', async () => {
    const db = fakeDatabase();
    const mine = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    const other = await createBoard(URL_BASE, KEY_B, db.fetchFn);
    await mine.setFav('s1', true);
    await mine.saveCond('rh=18');
    expect(await other.load()).toEqual({ favs: [], cond: null });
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
    expect(await board.load()).toEqual({ favs: ['s1'], cond: null });
  });

  it('保存先がエラーを返したら例外にする', async () => {
    const failing = async () => ({ ok: false, status: 401, json: async () => ({ error: 'Permission denied' }) });
    const board = await createBoard(URL_BASE, KEY_A, failing);
    await expect(board.load()).rejects.toThrow();
    await expect(board.setFav('s1', true)).rejects.toThrow();
  });
});
