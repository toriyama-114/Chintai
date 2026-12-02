import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { reviewApi } from './review-api.mjs';

const ids = ['layout', 'climate', 'exposure', 'management', 'facilities', 'route', 'disaster', 'lease', 'cost', 'market'];
const topics = ids.map((id) => ({ id, title: id, finding: '要確認', comment: '掲載情報', evidence: ['根拠'], check: '確認事項' }));
const facts = ['建物：マンション・構造は鉄筋コン', '部屋：2階・2LDK・専有面積50㎡'];
// 項目ごとに点数を変え、判断材料がない項目（null）と推定の点数も混ぜる。
const review = (label) => ({ model: 'test-model', review: Object.fromEntries(ids.map((id, i) =>
  [id, { score: i === 4 ? null : (i % 5) + 1, estimated: i === 1 || i === 4, comment: label + ' ' + id }])) });

it('手動の一括評価だけを実行し、10件揃った結果を部屋別に保存する', async () => {
  const storageDir = await mkdtemp(join(tmpdir(), 'room-review-test-'));
  const generate = vi.fn();
  // 周辺施設は、初回だけ地図データで調べられたことにする（2回目以降は調べられなかった扱い）。
  const around = { place: '東京都墨田区錦糸一丁目', lines: ['周辺施設（地図データ）：検索結果', '周辺のスーパー：500m以内に2件・800m以内に3件'] };
  const nearby = vi.fn().mockResolvedValue(null).mockResolvedValueOnce(around);
  vi.stubEnv('OPENAI_API_KEY', 'test-only');
  let server;
  async function boot() {
    let handler;
    reviewApi({ storageDir, generate, nearby }).configureServer({ middlewares: { use: (fn) => { handler = fn; } } });
    server = createServer((req, res) => handler(req, res, () => res.end()));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return 'http://127.0.0.1:' + server.address().port;
  }
  const close = () => new Promise((resolve) => server.close(resolve));
  let origin;
  const get = async (id = 's1') => (await fetch(origin + '/api/favorite-review?id=' + id)).json();
  const post = (previous, id = 's1', body = { facts, address: '東京都墨田区錦糸1' }) => fetch(origin + '/api/favorite-review?id=' + id, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ previous, topics, ...body }),
  });
  try {
    origin = await boot();
    expect(await get()).toMatchObject({ saved: null, busy: false });
    let finish;
    generate.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await Promise.all([post(null), post(null)]);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    expect((await get()).busy).toBe(true);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(nearby.mock.calls).toEqual([['東京都墨田区錦糸1']]);
    expect(generate).toHaveBeenCalledWith([...facts, ...around.lines]);
    finish(review('初回'));
    await vi.waitFor(async () => expect((await get()).busy).toBe(false));
    const first = (await get()).saved;
    expect(first.topics.map((t) => t.aiComment)).toEqual(ids.map((id) => '初回 ' + id));
    expect(first.topics.map((t) => t.score)).toEqual([1, 2, 3, 4, null, 1, 2, 3, 4, 5]);
    // 採点できなかった項目は「推定」にしない。
    expect(first.topics.filter((t) => t.estimated).map((t) => t.id)).toEqual(['climate']);
    expect(first).toMatchObject({ model: 'test-model', facts: [...facts, ...around.lines], map: { place: around.place } });
    // 地図データで調べられた周辺施設は、その結果を根拠として残す。
    expect(first.topics[4]).toMatchObject({ id: 'facilities', finding: '地図データ', evidence: around.lines });
    expect((await get('s2')).saved).toBeNull();
    await close();
    origin = await boot();
    expect((await get()).saved).toEqual(first);
    expect((await get('s2&alias=s1')).saved).toEqual(first);
    await post(null);
    expect(generate).toHaveBeenCalledTimes(1);
    generate.mockResolvedValueOnce({ model: 'test-model', review: { ...review('範囲外').review, layout: { score: 6, estimated: false, comment: '範囲外の点数' } } });
    await post(first.savedAt);
    await vi.waitFor(async () => expect((await get()).error).toBeTruthy());
    expect((await get()).saved).toEqual(first);
    generate.mockResolvedValueOnce(review('更新'));
    await post(first.savedAt);
    await vi.waitFor(async () => expect((await get()).saved.topics[0].aiComment).toBe('更新 layout'));
    // 地図データを調べられなくても評価は続け、調べられなかったことをAIに伝える。
    const updated = (await get()).saved;
    expect(updated.facts).toEqual([...facts, '周辺施設（地図データ）：取得できなかった']);
    expect(updated.map).toBeUndefined();
    expect(updated.topics[4]).toMatchObject({ finding: '要確認', evidence: ['根拠'] });
    // 部屋の情報がない依頼は、AIを呼ばずに断る。
    expect((await post((await get()).saved.savedAt, 's1', {})).status).toBe(400);
    vi.stubEnv('OPENAI_API_KEY', '');
    expect(await get()).toMatchObject({ enabled: false, saved: { roomId: 's1' } });
    expect(generate).toHaveBeenCalledTimes(3);
  } finally {
    if (server?.listening) await close();
    await rm(storageDir, { recursive: true, force: true });
    vi.unstubAllEnvs();
  }
});
