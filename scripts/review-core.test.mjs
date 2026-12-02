import { expect, it, vi } from 'vitest';
import { buildReview, describeProblem, generateReview, instructions, topicIds } from './review-core.mjs';

const topics = topicIds.map((id) => ({ id, title: id, finding: '要確認', comment: '掲載情報', evidence: ['根拠'], check: '確認事項' }));
const facts = ['建物：マンション・構造は鉄筋コン', '部屋：2階・2LDK・専有面積50㎡'];
const review = Object.fromEntries(topicIds.map((id, i) => [id, { score: i === 4 ? null : (i % 5) + 1, estimated: i === 1 || i === 4, comment: ' コメント ' + id }]));
const answer = (body, status = 200) => ({ ok: status === 200, status, json: async () => body });
const completed = { status: 'completed', output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(review) }] }] };

it('OpenAI には、渡されたキーで、決まった基準と10項目の形を1回だけ送る', async () => {
  const fetcher = vi.fn().mockResolvedValue(answer(completed));
  expect(await generateReview(facts, { apiKey: 'test-key', fetcher })).toEqual({ model: 'gpt-6.2-sol', review });
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, init] = fetcher.mock.calls[0];
  expect(url).toBe('https://api.openai.com/v1/responses');
  expect(init.headers.Authorization).toBe('Bearer test-key');
  const body = JSON.parse(init.body);
  expect(body).toMatchObject({ model: 'gpt-6.2-sol', store: false, instructions, input: facts.join('\n') });
  // 10項目の採点に加えて、貸主や仲介会社が強調しない懸念点の一覧も必ず返させる
  expect(body.text.format.schema.required).toEqual([...topicIds, 'concerns']);
  expect(body.text.format.schema.properties.concerns.items.required).toEqual(['kind', 'title', 'basis', 'ask']);
  expect(instructions).toContain('貸主や仲介会社が強調しない懸念点（concerns）');
  // キーは OpenAI への送信にだけ使う（本文には入れない）
  expect(init.body).not.toContain('test-key');
});

it('OpenAI が断ったときは、理由が分かる説明にする', async () => {
  const failing = (status) => generateReview(facts, { apiKey: 'k', fetcher: async () => answer({}, status) });
  await expect(failing(401)).rejects.toMatchObject({ status: 401, message: 'OpenAIのAPIキーを確認してください。' });
  await expect(failing(429)).rejects.toMatchObject({ status: 429, message: 'OpenAIの利用枠または混雑状況を確認してください。' });
  await expect(failing(404)).rejects.toThrow('OpenAIのAPIキーとモデルの設定を確認してください。');
  await expect(generateReview(facts, { apiKey: 'k', fetcher: async () => answer({ status: 'incomplete', output: [] }) })).rejects.toThrow('10項目の回答が揃いませんでした。');
  expect(describeProblem(new TypeError('Failed to fetch'))).toBe('AIとの通信または評価の保存に失敗しました。');
  expect(describeProblem(new Error('OpenAIのAPIキーを確認してください。'))).toBe('OpenAIのAPIキーを確認してください。');
});

it('周辺施設を調べてから採点し、保存する形にまとめる', async () => {
  const around = { place: '東京都墨田区錦糸一丁目', lines: ['周辺施設（地図データ）：検索結果', '周辺のスーパー：500m以内に2件'] };
  const generate = vi.fn().mockResolvedValue({ model: 'test-model', review });
  const saved = await buildReview({ id: 's1', topics, facts, address: '東京都墨田区錦糸1' }, { generate, nearby: async () => around });
  expect(generate).toHaveBeenCalledWith([...facts, ...around.lines]);
  expect(saved).toMatchObject({ roomId: 's1', model: 'test-model', facts: [...facts, ...around.lines], map: { place: around.place } });
  expect(Number.isFinite(Date.parse(saved.savedAt))).toBe(true);
  expect(saved.topics.map((t) => t.score)).toEqual([1, 2, 3, 4, null, 1, 2, 3, 4, 5]);
  expect(saved.topics[0].aiComment).toBe('コメント layout');
  // 採点できなかった項目は「推定」にしない。地図データで調べられた周辺施設は、その結果を根拠として残す。
  expect(saved.topics.filter((t) => t.estimated).map((t) => t.id)).toEqual(['climate']);
  expect(saved.topics[4]).toMatchObject({ id: 'facilities', finding: '地図データ', evidence: around.lines });

  // 懸念点の一覧が無い回答（古い形）は、一覧なしで保存する
  expect('concerns' in saved).toBe(false);

  // 線路や幹線道路など、掲載文がふつう触れないものもAIに渡す。懸念点は形をそろえ、最大5件まで保存する
  const road = '周辺の気になりうる施設（地図データ）：「東京都墨田区錦糸一丁目」の中心から半径300m以内に、幹線道路・高速道路（京葉道路）。建物からの実際の距離は分からない';
  const concern = (n, extra = {}) => ({ kind: '見せ方', title: ` 懸念${n} `, basis: '入力の事実', ask: '確かめ方', ...extra });
  generate.mockResolvedValueOnce({ model: 'test-model', review: { ...review, concerns: [
    concern(1, { kind: '不利な条件' }), concern(2, { kind: '知らない種類' }), concern(3, { ask: '' }), { title: 5 }, concern(4), concern(5), concern(6), concern(7),
  ] } });
  const flagged = await buildReview({ id: 's1', topics, facts, address: '東京都墨田区錦糸1' }, { generate, nearby: async () => ({ ...around, concerns: road }) });
  expect(generate).toHaveBeenLastCalledWith([...facts, ...around.lines, road]);
  expect(flagged.concerns.map((c) => c.title)).toEqual(['懸念1', '懸念2', '懸念4', '懸念5', '懸念6']);
  expect(flagged.concerns.map((c) => c.kind)).toEqual(['不利な条件', '見せ方', '見せ方', '見せ方', '見せ方']);
  // 周辺施設の根拠には、買い物・通院の施設だけを残す
  expect(flagged.topics[4].evidence).toEqual(around.lines);
  generate.mockResolvedValueOnce({ model: 'test-model', review: { ...review, concerns: [] } });
  expect((await buildReview({ id: 's1', topics, facts }, { generate, nearby: async () => null })).concerns).toEqual([]);

  // 住所が無い・調べられないときも評価は続け、調べられなかったことをAIに伝える
  const plain = await buildReview({ id: 's1', topics, facts }, { generate, nearby: async () => around });
  expect(plain.facts).toEqual([...facts, '周辺施設（地図データ）：取得できなかった']);
  expect(plain.map).toBeUndefined();
  // 点数が範囲外の回答は受け取らない
  generate.mockResolvedValueOnce({ model: 'm', review: { ...review, layout: { score: 6, estimated: false, comment: 'x' } } });
  await expect(buildReview({ id: 's1', topics, facts }, { generate, nearby: async () => null })).rejects.toThrow('10項目の回答が揃いませんでした。');
});
