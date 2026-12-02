import { expect, it } from 'vitest';
import { dataset } from '../data/dataset';
import type { Property } from '../data/properties';
import { reviewFavorite } from './favorite-review';
import { DEFAULTS } from './conditions';
import { evaluateTopics, REVIEW_GROUPS, reviewFacts, reviewTone } from './review-topics';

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

it('AIには感想文ではなく事実を渡し、分からないことは「不明」「未確認」と書く', () => {
  const p = { ...room, floors: 5, structure: null, twoOk: null, deposit: 82000, keyMoney: 123000 };
  const c = { ...DEFAULTS, rentMax: 8, inclFee: true, commuteA: { station: '品川', max: 30 } };
  const facts = reviewFacts(p, null, reviewFavorite(p, peers), c, 2026);
  const line = (head: string) => facts.find((f) => f.startsWith(head)) ?? '';
  expect(line('建物：')).toContain('構造は不明・築12年（2014年ごろ建築）・5階建');
  expect(line('部屋：')).toContain('1階・向きは不明・1LDK・専有面積40㎡');
  expect(line('費用：')).toContain('敷金と礼金の合計は賃料の2.5か月分');
  expect(line('ふたりの家賃の上限：')).toContain('8万円（管理費込みで判定）。この部屋は上限を超える');
  expect(line('類似募集との比較：')).toContain('中央値は管理費込み92,500円。この部屋は85,000円で、差は-8.1%');
  expect(line('二人入居：')).toBe('二人入居：未確認');
  expect(line('掲載元の詳細ページ：')).toContain('取得できていない');
  // 長く決まっていない部屋かどうかの手がかりとして、掲載からの日数を渡す。分からないときは行を出さない。
  expect(reviewFacts({ ...p, daysAgo: 75 }, null, reviewFavorite(p, peers), c, 2026).find((f) => f.startsWith('掲載からの日数：'))).toContain('最初に見つけてから75日');
  expect(reviewFacts({ ...p, daysAgo: null }, null, reviewFavorite(p, peers), c, 2026).some((f) => f.startsWith('掲載からの日数：'))).toBe(false);
  // 通勤先は所要時間と上限だけを渡し、駅名は渡さない。設定していない人の行は出さない。
  expect(line('ふたりの通勤')).toMatch(/Aさんの通勤先まで(約\d+分|所要時間不明)（上限30分）$/);
  expect(facts.join('\n')).not.toContain('品川');
  expect(reviewFacts(p, null, reviewFavorite(p, []), DEFAULTS, 2026)).toEqual(expect.arrayContaining([
    'ふたりの通勤：通勤先が未設定', '類似募集との比較：近い条件の募集は0件で、比較の基準（5件以上）に満たない',
  ]));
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
