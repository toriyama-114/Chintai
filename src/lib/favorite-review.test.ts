import { expect, it } from 'vitest';
import { dataset } from '../data/dataset';
import type { Property } from '../data/properties';
import { reviewFavorite } from './favorite-review';
import { evaluateTopics, REVIEW_GROUPS, reviewTone } from './review-topics';

const room: Property = {
  ...dataset().properties[0], id: 'favorite', rent: 82000, fee: 3000, area: 40, age: 12,
  floor: 1, type: 'mansion', direction: null, layoutLabel: '1LDK',
  access: [{ station: '新宿', line: '山手線', walk: 7 }],
};
function peer(id: number, change: Partial<Property> = {}): Property {
  return { ...room, id: `peer-${id}`, rent: 92000, floor: 3, ...change };
}
const peers = Array.from({ length: 6 }, (_, i) => peer(i, i < 3 ? { floor: 1, rent: 87000 } : {}));

it('本人・条件違いを除き、類似募集の偶数件の中央値を管理費込みで比べる', () => {
  const excluded = [
    room, peer(12, { ward: '別の区' }), peer(13, { layoutLabel: '1SLDK' }), peer(14, { area: 45 }),
    peer(15, { age: 23 }), peer(16, { type: 'house' }), peer(17, { access: [] }),
    peer(18, { access: [{ ...room.access[0], bus: true }] }), peer(19, { access: [{ ...room.access[0], walk: 13 }] }),
    peer(20, { access: [{ ...room.access[0], station: '東京' }] }),
  ];
  const r = reviewFavorite(room, [...excluded, ...peers]);
  expect(r).toMatchObject({ kind: 'compared', count: 6, monthlyMedian: 92500, delta: -7500, rentMedian: 89500 });
  if (r.kind === 'compared') {
    expect(r.clues).toHaveLength(1);
    expect(r.clues[0]).toContain('1階以下（3件）が90,000円');
    expect(r.examples).toHaveLength(3);
  }
});

it('比較が4件以下、または対象の駅が不明なら価格判定を保留する', () => {
  expect(reviewFavorite(room, peers.slice(0, 4))).toEqual({ kind: 'insufficient', count: 4 });
  expect(reviewFavorite({ ...room, access: [] }, peers)).toEqual({ kind: 'insufficient', count: 0 });
});

it('同条件側が割安でないときや片側が3件に満たないときは、低層階を理由に挙げない', () => {
  expect(reviewFavorite(room, peers.slice(1))).toMatchObject({ kind: 'compared', clues: [] });
  expect(reviewFavorite(room, peers.map((p) => ({ ...p, rent: 95000 })))).toMatchObject({ kind: 'compared', clues: [] });
});

it('管理費が賃料差を逆転させる場合は、安さの理由を生成しない', () => {
  expect(reviewFavorite({ ...room, fee: 14000 }, peers)).toMatchObject({ kind: 'compared', rentMedian: 89500, delta: 3500, clues: [] });
});

it('10項目すべてに個別の結果・根拠・確認方法があり、比較募集がなくても表示できる', () => {
  const topics = evaluateTopics(room, null, reviewFavorite(room, []));
  expect(new Set(topics.map((t) => t.id)).size).toBe(10);
  expect(topics.every((t) => t.comment && t.evidence.length && t.check)).toBe(true);
  expect(topics.find((t) => t.id === 'facilities')?.finding).toBe('要確認');
  expect(topics.find((t) => t.id === 'disaster')?.finding).toBe('要確認');
  expect(topics.find((t) => t.id === 'market')?.comment).toContain('保留');
});

it('10項目はどれか一つの見出しの下に並び、結果は3つの印のどれかになる', () => {
  const topics = evaluateTopics({ ...room, twoOk: false }, null, reviewFavorite(room, peers));
  expect(REVIEW_GROUPS.flatMap((g) => g.ids).sort()).toEqual(topics.map((t) => t.id).sort());
  expect(reviewTone(topics.find((t) => t.id === 'lease')!.finding)).toBe('warn');
  expect(reviewTone(topics.find((t) => t.id === 'disaster')!.finding)).toBe('check');
  expect(reviewTone(topics.find((t) => t.id === 'market')!.finding)).toBe('info');
  expect(reviewTone('古い形式の結果')).toBe('check');
});

it('二人入居不可の判定は契約欄に限定し、敷金は期間別小計に含めない', () => {
  const p = { ...room, twoOk: false, deposit: 170000, keyMoney: 120000 };
  const market = reviewFavorite(p, peers);
  const topics = evaluateTopics(p, null, market);
  const allowed = evaluateTopics({ ...p, twoOk: true }, null, market);
  expect(topics.filter((t) => t.id !== 'lease')).toEqual(allowed.filter((t) => t.id !== 'lease'));
  expect(topics.find((t) => t.id === 'lease')?.finding).toBe('条件に注意');
  expect(topics.find((t) => t.id === 'cost')?.comment).toContain('半年で630,000円、2年で2,160,000円');
});
