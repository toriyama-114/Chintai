import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { reviewApi } from './review-api.mjs';

const ids = ['layout', 'climate', 'exposure', 'management', 'facilities', 'route', 'disaster', 'lease', 'cost', 'market'];
const topics = ids.map((id) => ({ id, title: id, finding: '要確認', comment: '掲載情報', evidence: ['根拠'], check: '確認事項' }));

it('手動の一括評価だけを実行し、10件揃った結果を部屋別に保存する', async () => {
  const storageDir = await mkdtemp(join(tmpdir(), 'room-review-test-'));
  const generate = vi.fn();
  vi.stubEnv('OPENAI_API_KEY', 'test-only');
  let server;
  async function boot() {
    let handler;
    reviewApi({ storageDir, generate }).configureServer({ middlewares: { use: (fn) => { handler = fn; } } });
    server = createServer((req, res) => handler(req, res, () => res.end()));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return 'http://127.0.0.1:' + server.address().port;
  }
  const close = () => new Promise((resolve) => server.close(resolve));
  let origin;
  const get = async (id = 's1') => (await fetch(origin + '/api/favorite-review?id=' + id)).json();
  const post = (previous, id = 's1') => fetch(origin + '/api/favorite-review?id=' + id, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ previous, topics }),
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
    finish(Object.fromEntries(ids.map((id) => [id, '初回 ' + id])));
    await vi.waitFor(async () => expect((await get()).busy).toBe(false));
    const first = (await get()).saved;
    expect(first.topics.map((t) => t.aiComment)).toEqual(ids.map((id) => '初回 ' + id));
    expect((await get('s2')).saved).toBeNull();
    await close();
    origin = await boot();
    expect((await get()).saved).toEqual(first);
    expect((await get('s2&alias=s1')).saved).toEqual(first);
    await post(null);
    expect(generate).toHaveBeenCalledTimes(1);
    generate.mockResolvedValueOnce({ layout: '不完全な評価' });
    await post(first.savedAt);
    await vi.waitFor(async () => expect((await get()).error).toBeTruthy());
    expect((await get()).saved).toEqual(first);
    generate.mockResolvedValueOnce(Object.fromEntries(ids.map((id) => [id, '更新 ' + id])));
    await post(first.savedAt);
    await vi.waitFor(async () => expect((await get()).saved.topics[0].aiComment).toBe('更新 layout'));
    vi.stubEnv('OPENAI_API_KEY', '');
    expect(await get()).toMatchObject({ enabled: false, saved: { roomId: 's1' } });
    expect(generate).toHaveBeenCalledTimes(3);
  } finally {
    if (server?.listening) await close();
    await rm(storageDir, { recursive: true, force: true });
    vi.unstubAllEnvs();
  }
});
