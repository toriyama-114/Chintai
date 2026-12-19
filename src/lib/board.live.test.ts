// 実際の保存先（Firebase）に対する確認。ふだんの npm test では動かない。
//
//   PowerShell:  $env:LIVE_BOARD = '1'; npx vitest run src/lib/board.live.test.ts
//
// - テスト用の鍵（リポジトリに書いてある使い捨ての鍵）のボードだけを使い、最後に丸ごと消す。
//   自分たちのボード（data.key の鍵）には触れない。
// - firebase/database.rules.json を公開し直したあとに、ルールとアプリの動きが合っているかを確かめるためのもの。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BOARD_DB_URL } from '../board-config';
import { fromBase64Url } from '../data/remote';
import { createBoard, histId } from './board';
import { createCondSync } from './cond-sync';
import { fromParams, toParams } from './conditions';
import { KEY_A } from './fake-db';
import { createReviewCloud } from './review-cloud';

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const live = Boolean(env?.LIVE_BOARD) && Boolean(BOARD_DB_URL);
const canon = (query: string) => toParams(fromParams(new URLSearchParams(query))).toString();

async function boardUrl(): Promise<string> {
  const raw = fromBase64Url(KEY_A);
  const label = new TextEncoder().encode('board:');
  const joined = new Uint8Array(label.length + raw.length);
  joined.set(label);
  joined.set(raw, label.length);
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', joined))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${BOARD_DB_URL}/boards/${hash.slice(0, 32)}`;
}

const put = (url: string, value: unknown) => fetch(url, { method: 'PUT', body: JSON.stringify(value) });

async function device() {
  const client = await createBoard(BOARD_DB_URL, KEY_A);
  const initial = await client.load();
  const d = {
    cond: canon(initial.cond ?? ''),
    adopted: [] as string[],
    client,
    sync: createCondSync({
      client,
      initial,
      start: canon(initial.cond ?? ''),
      canon,
      onAdopt: (query, why) => {
        d.cond = query;
        d.adopted.push(why);
      },
    }),
    async change(params: Record<string, string | null>) {
      const next = new URLSearchParams(d.cond);
      for (const [k, v] of Object.entries(params)) {
        if (v === null) next.delete(k);
        else next.set(k, v);
      }
      d.cond = canon(next.toString());
      d.sync.setLocal(d.cond);
      await d.sync.save();
    },
  };
  return d;
}

describe.skipIf(!live)('実際の保存先での確認（テスト用のボード）', () => {
  let base = '';

  beforeAll(async () => {
    base = await boardUrl();
    await put(`${base}.json`, null);
  });

  afterAll(async () => {
    const res = await put(`${base}.json`, null);
    expect(res.ok).toBe(true);
    expect(await (await fetch(`${base}.json`)).json()).toBeNull();
  });

  it('ルール: 決まった形の書き込みだけを受け付ける', async () => {
    const ok = async (path: string, value: unknown) => (await put(`${base}${path}.json`, value)).status;
    expect(await ok(`/hist/${histId(Date.now())}`, 'x'.repeat(100))).toBe(200);
    expect(await ok('/cond', 'x'.repeat(3999))).toBe(200);
    // 内見予定（お気に入りと同じ形）
    expect(await ok(`/visits/${'a'.repeat(24)}`, 'x'.repeat(100))).toBe(200);
    expect(await ok('/visits/short', 'x')).toBe(401);
    expect(await ok(`/visits/${'a'.repeat(24)}`, 'x'.repeat(400))).toBe(401);
    // 内見チェック（1 部屋分をまとめて保存するので、お気に入りより大きい）
    expect(await ok(`/checks/${'a'.repeat(24)}`, 'x'.repeat(19999))).toBe(200);
    expect(await ok('/checks/short', 'x')).toBe(401);
    expect(await ok(`/checks/${'a'.repeat(24)}`, 'x'.repeat(20000))).toBe(401);
    expect(await ok(`/saved/${histId(Date.now())}`, 'x'.repeat(100))).toBe(200);
    expect(await ok('/saved/short', 'x')).toBe(401);
    // 形の違う ID・大きすぎる値・文字列以外・決めていない場所は拒否される
    expect(await ok('/hist/short', 'x')).toBe(401);
    expect(await ok(`/hist/${'A'.repeat(20)}`, 'x')).toBe(401);
    expect(await ok(`/hist/${histId(Date.now())}`, 'x'.repeat(4000))).toBe(401);
    expect(await ok(`/hist/${histId(Date.now())}`, { nested: true })).toBe(401);
    expect(await ok('/cond', 'x'.repeat(4000))).toBe(401);
    expect(await ok('/other', 'x')).toBe(401);
    expect((await put(`${BOARD_DB_URL}/boards/not-a-board-id/cond.json`, 'x')).status).toBe(401);
    expect((await fetch(`${BOARD_DB_URL}/boards.json`)).status).toBe(401);
    await put(`${base}.json`, null);
  });

  it('ルール: AI評価の保存先も、決まった形の書き込みだけを受け付け、保存した評価を読み戻せる', async () => {
    const reviews = base.replace('/boards/', '/reviews/');
    const room = 'a'.repeat(24);
    const ok = async (path: string, value: unknown) => (await put(`${reviews}${path}.json`, value)).status;
    try {
      expect(await ok(`/saved/${room}`, 'x'.repeat(99999))).toBe(200);
      expect(await ok(`/saved/${room}`, 'x'.repeat(100000))).toBe(401);
      expect(await ok(`/saved/${room}`, { nested: true })).toBe(401);
      expect(await ok('/saved/short', 'x')).toBe(401);
      expect(await ok('/other', 'x')).toBe(401);
      expect((await fetch(`${BOARD_DB_URL}/reviews.json`)).status).toBe(401);

      const cloud = await createReviewCloud(BOARD_DB_URL, KEY_A);
      const saved = { roomId: 's000000000101', savedAt: new Date().toISOString(), topics: [] };
      await cloud.putSaved(saved);
      expect(await cloud.loadSaved(['s000000000202', 's000000000101'])).toEqual(saved);
    } finally {
      await put(`${reviews}.json`, null);
    }
  }, 30_000);

  it('2 台で開く: 開いただけでは変わらず、1 つ変えても相手の条件は残り、履歴から戻せる', async () => {
    const me = await device();
    await me.change({ ly: '2k.2dk.2ldk', wk: '20', bt: 'a.m', so: 'newer' });
    const mine = me.cond;

    // 相手が開く → 同じ条件が見える。読み直しても、離れても、ボードは変わらない
    const before = await (await fetch(`${base}.json`)).text();
    const partner = await device();
    expect(partner.cond).toBe(mine);
    await partner.sync.refresh();
    partner.sync.flush();
    await partner.sync.history();
    expect(await (await fetch(`${base}.json`)).text()).toBe(before);

    // 自分がさらに変える。相手は古い画面のまま 1 つだけ変える
    await me.change({ rh: '18', wk: '10' });
    await partner.change({ f: 'bt' });
    const both = canon('rh=18&ly=2k.2dk.2ldk&wk=10&bt=a.m&f=bt&so=newer');
    expect((await me.client.load()).cond).toBe(both);
    expect(partner.cond).toBe(both);
    await me.sync.refresh();
    expect(me.cond).toBe(both);

    // 相手がすべて解除 → 履歴から、前の条件に戻せる
    await partner.change({ rh: null, ly: null, wk: null, bt: null, f: null, so: null });
    expect((await me.client.load()).cond).toBe('');
    await me.sync.refresh();
    const history = await me.sync.history();
    expect(history[0].q).toBe('');
    expect(history.map((e) => e.q)).toContain(both);

    me.cond = canon(both);
    me.sync.setLocal(me.cond);
    await me.sync.save();
    await partner.sync.refresh();
    expect(partner.cond).toBe(both);
    expect((await partner.client.load()).cond).toBe(both);
  }, 60_000);

  it('日本語の駅名をたくさん含む条件も保存できる', async () => {
    const client = await createBoard(BOARD_DB_URL, KEY_A);
    const stations = Array.from({ length: 150 }, (_, i) => `新御茶ノ水${i}`).join('.');
    const query = new URLSearchParams({ st: stations, ar: '千代田区.中央区.港区', rh: '25' }).toString();
    await client.saveCond(query);
    await client.saveHist(histId(Date.now()), query, Date.now());
    const state = await client.load();
    expect(state.cond).toBe(query);
    expect(state.hist[0].q).toBe(query);
  }, 30_000);
});
