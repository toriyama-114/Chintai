import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { KEY_A, KEY_B, URL_BASE, fakeDatabase } from '../src/lib/fake-db';
import { createReviewCloud } from '../src/lib/review-cloud';
import { reviewApi } from './review-api.mjs';
import { cloudStore } from './review-cloud.mjs';

const ids = ['layout', 'climate', 'exposure', 'management', 'facilities', 'route', 'disaster', 'lease', 'cost', 'market'];
const review = (roomId, savedAt, label) => ({ roomId, savedAt, model: 'test-model', facts: ['建物：マンション'],
  topics: ids.map((id) => ({ id, title: id, finding: '要確認', comment: '掲載情報', evidence: ['根拠'], check: '確認事項', aiComment: label + ' ' + id, score: 3, estimated: false })) });

let storageDir;
let db;
/** 自宅の PC のローカル版（同じ保存先・同じ鍵） */
const pc = async (key = KEY_A) => reviewApi({ storageDir, cloud: () => cloudStore({ dbUrl: URL_BASE, keyB64: key, fetchFn: db.fetchFn }) });
/** 鍵付きリンクを開いた端末のブラウザ */
const phone = (key = KEY_A) => createReviewCloud(URL_BASE, key, db.fetchFn);

beforeEach(async () => {
  storageDir = await mkdtemp(join(tmpdir(), 'room-review-cloud-'));
  db = fakeDatabase();
});

afterEach(async () => {
  await rm(storageDir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

it('PC に保存した評価がクラウドに送られ、同じ鍵の端末から読める', async () => {
  const first = review('s1', '2026-11-30T00:00:00.000Z', 'PC');
  await writeFile(join(storageDir, 's1.json'), JSON.stringify(first));
  await writeFile(join(storageDir, 'memo.json'), '{}');
  const mine = await phone();
  expect(await mine.loadSaved(['s1'])).toBeNull();

  await (await pc()).api.sync();
  expect(await mine.loadSaved(['s1'])).toEqual(first);
  // 別の ID（同じ部屋の別の掲載）から開いても見つかる
  expect(await mine.loadSaved(['s2', 's1'])).toEqual(first);

  // データベースに置かれるのは暗号文だけ。鍵が違えば読めない
  expect(JSON.stringify(db.root)).not.toMatch(/PC layout|マンション|s1"/);
  expect(await (await phone(KEY_B)).loadSaved(['s1'])).toBeNull();

  // 送り済みのものは、起動し直しても送り直さない。評価し直したものだけを送る
  const before = db.writes().length;
  await (await pc()).api.sync();
  expect(db.writes().length).toBe(before);
  const second = review('s1', '2026-12-01T00:00:00.000Z', 'やり直し');
  await writeFile(join(storageDir, 's1.json'), JSON.stringify(second));
  await (await pc()).api.sync();
  expect(db.writes().length).toBe(before + 1);
  expect(await mine.loadSaved(['s1'])).toEqual(second);
});

it('ブラウザで採点した評価をクラウドに保存でき、別の端末から読める。新しいほうが選ばれる', async () => {
  const mine = await phone();
  const partner = await phone();
  const made = review('s1', '2026-12-02T00:00:00.000Z', 'ブラウザ');
  await mine.putSaved(made);
  expect(await partner.loadSaved(['s1'])).toEqual(made);

  // 同じ部屋の別の掲載 ID で保存された評価があれば、新しいほうを返す
  await partner.putSaved(review('s2', '2026-12-03T00:00:00.000Z', '別の掲載'));
  expect((await mine.loadSaved(['s1', 's2'])).roomId).toBe('s2');
  // 数十KBの評価も、保存先のルールの範囲に収まる
  const large = { ...made, facts: Array.from({ length: 60 }, () => '設備：' + 'あ'.repeat(300)) };
  await mine.putSaved(large);
  expect(await partner.loadSaved(['s1'])).toEqual(large);
  await expect(mine.loadSaved(['x1'])).rejects.toThrow('bad room id');
});

it('クラウドに送れなくても PC の評価は残り、つながったら送る。保存先のルールが古いときは、公開し直すよう知らせる', async () => {
  const saved = review('s9', '2026-11-30T00:00:00.000Z', 'PC');
  await writeFile(join(storageDir, 's9.json'), JSON.stringify(saved));
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const home = await pc();

  db.deny = () => true;
  await home.api.sync();
  await home.api.sync();
  expect(log).toHaveBeenCalledTimes(1);
  expect(log.mock.calls[0][0]).toContain('database.rules.json');

  db.deny = null;
  await home.api.sync();
  expect(await (await phone()).loadSaved(['s9'])).toEqual(saved);
});
