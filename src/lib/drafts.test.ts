import { expect, it } from 'vitest';
import { dataset } from '../data/dataset';
import type { Property } from '../data/properties';
import { DRAFT_DAYS, findDrafts, similarTo } from './drafts';

const fav: Property = {
  ...dataset().properties[0], id: 'fav', name: 'お気に入りの部屋', type: 'mansion', layoutLabel: '2LDK',
  rent: 150000, fee: 10000, area: 50, age: 10, daysAgo: 30, aliases: undefined,
  access: [{ station: '錦糸町', line: 'JR総武線', walk: 5 }],
};
const room = (id: string, change: Partial<Property> = {}): Property => ({ ...fav, id, name: id, daysAgo: 0, ...change });

it('種類・間取り・駅・月額・面積・築年数が近い部屋を、似ているとする', () => {
  expect(similarTo(room('a', { rent: 155000, area: 55, age: 18, access: [{ station: '錦糸町', line: 'JR総武線', walk: 10 }] }), fav))
    .toEqual(['錦糸町駅 徒歩10分', '2LDK', '月額+5,000円']);
  expect(similarTo(room('b', { rent: 145000 }), fav)).toContain('月額−5,000円');
});

it('条件がひとつでも外れたら似ていないとする', () => {
  const misses: Partial<Property>[] = [
    { type: 'apartment' },
    { layoutLabel: '2SLDK' },
    { rent: 167000 }, // 月額 177,000 円（+10% を超える）
    { area: 58 }, // +16%
    { age: 21 },
    { access: [{ station: '錦糸町', line: 'JR総武線', walk: 11 }] }, // お気に入り＋5分を超える
    { access: [{ station: '大手町', line: '東京メトロ丸ノ内線', walk: 5 }] },
    { access: [{ station: '錦糸町', line: 'バス', walk: 3, bus: true }] },
  ];
  for (const change of misses) expect(similarTo(room('x', change), fav), JSON.stringify(change)).toBeNull();
  expect(similarTo(fav, fav)).toBeNull();
});

it('新着のうち似ている部屋だけを、新しい順・月額の差が小さい順に出し、いちばん近いお気に入りを示す', () => {
  const other: Property = { ...fav, id: 'fav2', name: '別のお気に入り', rent: 152000 };
  const drafts = findDrafts([
    fav, other,
    room('old', { daysAgo: DRAFT_DAYS + 1 }),
    room('unknown', { daysAgo: null }),
    room('far', { layoutLabel: '1K' }),
    room('yesterday', { daysAgo: 1, rent: 151000 }),
    room('today-far', { rent: 158000 }),
    room('today-near', { rent: 152500 }),
    room('skipped'),
  ], [fav, other], new Set(['skipped']));
  expect(drafts.map((m) => m.p.id)).toEqual(['today-near', 'today-far', 'yesterday']);
  expect(drafts[0].like.id).toBe('fav2');
  expect(drafts[2].like.id).toBe('fav');
});

it('お気に入りに入っている部屋（まとめられた古い ID を含む）や、お気に入りが無いときは出さない', () => {
  const merged = { ...fav, aliases: ['d123'] };
  expect(findDrafts([room('d123')], [merged], new Set())).toEqual([]);
  expect(findDrafts([room('a')], [], new Set())).toEqual([]);
});
