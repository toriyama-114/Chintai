import { afterEach, expect, it, vi } from 'vitest';
import { dataset } from '../data/dataset';
import type { Property } from '../data/properties';
import { DEFAULTS } from './conditions';
import { clearBatch, inPool, runBatch, startBatch, stopBatch, type BatchItem } from './review-batch';
import { reviewLocally } from './review-client';

const base = dataset().properties[0];
const rooms: Property[] = ['s1', 's2', 's3'].map((id, i) => ({ ...base, id, name: `部屋${i + 1}` }));

afterEach(() => {
  vi.unstubAllGlobals();
  clearBatch();
});

function recorder() {
  const log: string[] = [];
  const items = new Map<string, Partial<BatchItem>>();
  const update = (id: string, change: Partial<BatchItem>) => {
    log.push(`${id}:${change.state}`);
    items.set(id, { ...items.get(id), ...change });
  };
  return { log, items, update };
}

it('1件ずつ順番に評価し、失敗しても次の部屋へ進む', async () => {
  const r = recorder();
  const calls: string[] = [];
  await runBatch(rooms, async (p) => {
    calls.push(p.id);
    if (p.id === 's2') throw new Error('OpenAIに接続できませんでした。');
  }, { update: r.update, stopped: () => false });
  expect(calls).toEqual(['s1', 's2', 's3']);
  expect(r.log).toEqual(['s1:running', 's1:done', 's2:running', 's2:failed', 's3:running', 's3:done']);
  expect(r.items.get('s2')?.error).toBe('OpenAIに接続できませんでした。');
});

it('止めるよう頼まれたら、評価中の1件を終えてから残りを skipped にする', async () => {
  const r = recorder();
  let stop = false;
  await runBatch(rooms, async (p) => {
    if (p.id === 's1') stop = true;
  }, { update: r.update, stopped: () => stop });
  expect(r.log).toEqual(['s1:running', 's1:done', 's2:skipped', 's3:skipped']);
});

it('inPool は同時に limit 件までしか動かさず、結果を元の並びで返す', async () => {
  let active = 0;
  let peak = 0;
  const out = await inPool([5, 1, 4, 2, 3], 2, async (n) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, n));
    active--;
    return n * 10;
  });
  expect(out).toEqual([50, 10, 40, 20, 30]);
  expect(peak).toBe(2);
});

it('startBatch は進み具合を共有し、実行中に重ねて始めない。stopBatch で残りを止める', async () => {
  let release!: () => void;
  const review = vi.fn((p: Property) => (p.id === 's1' ? new Promise<void>((resolve) => { release = resolve; }) : Promise.resolve()));
  const options = { listings: [], c: DEFAULTS, direct: false };
  const running = startBatch(rooms, options, review);
  await startBatch(rooms, options, review); // 実行中なので何もしない
  expect(review).toHaveBeenCalledTimes(1);
  stopBatch();
  release();
  await running;
  expect(review).toHaveBeenCalledTimes(1);
});

// ---- ローカル版のサーバーに頼むときの流れ ----

const topic = { id: 'price', title: 't', finding: 'f', comment: 'c', check: 'k', evidence: [] };
const savedAt = (at: string) => ({ roomId: 's1', savedAt: at, topics: [{ ...topic, aiComment: 'a' }] });

function serverReplies(...bodies: object[]) {
  const sent: { method: string; body?: string }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    sent.push({ method: init?.method ?? 'GET', body: init?.body as string | undefined });
    const body = bodies.shift();
    return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
  }));
  return sent;
}

const input = { topics: [], facts: ['家賃 8万円'] };
const noWait = { wait: async () => {} };

it('ローカル版では、POST のあと評価が終わるまで待ち、新しい評価を返す', async () => {
  const sent = serverReplies(
    { enabled: true, busy: true, error: null, saved: savedAt('2026-01-01T00:00:00Z') },
    { enabled: true, busy: true, error: null, saved: savedAt('2026-01-01T00:00:00Z') },
    { enabled: true, busy: false, error: null, saved: savedAt('2026-12-02T00:00:00Z') },
  );
  const saved = await reviewLocally(rooms[0], input, '2026-01-01T00:00:00Z', noWait);
  expect(saved.savedAt).toBe('2026-12-02T00:00:00Z');
  expect(sent.map((s) => s.method)).toEqual(['POST', 'GET', 'GET']);
  expect(JSON.parse(sent[0].body!)).toMatchObject({ previous: '2026-01-01T00:00:00Z', facts: ['家賃 8万円'] });
});

it('ローカル版で評価に失敗したら、サーバーの理由で失敗する', async () => {
  serverReplies(
    { enabled: true, busy: true, error: null, saved: null },
    { enabled: true, busy: false, error: 'OpenAIの利用上限に達しました。', saved: null },
  );
  await expect(reviewLocally(rooms[0], input, null, noWait)).rejects.toThrow('OpenAIの利用上限に達しました。');
});

it('ローカル版で評価が新しくならなかったら、保存されなかったとして失敗する', async () => {
  serverReplies({ enabled: true, busy: false, error: null, saved: savedAt('2026-01-01T00:00:00Z') });
  await expect(reviewLocally(rooms[0], input, '2026-01-01T00:00:00Z', noWait)).rejects.toThrow('評価が保存されませんでした。');
});
