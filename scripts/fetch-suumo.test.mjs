import { describe, expect, it } from 'vitest';
import { detailQueue } from './fetch-suumo.mjs';

const room = (id, firstSeen, extra = {}) => ({ id, source: 'suumo', fx: false, firstSeen, ...extra });

describe('詳細ページを読む順番', () => {
  it('見つけた日の古い順に並べ、同じ日なら一覧の順を保つ', () => {
    const rooms = [
      room('a', '2026-12-04', { ward: '千代田区' }),
      room('b', '2026-12-02', { ward: '千代田区' }),
      room('c', '2026-12-04', { ward: '江戸川区' }),
      room('d', '2026-11-30', { ward: '江戸川区' }),
      room('e', '2026-12-02', { ward: '江戸川区' }),
    ];
    expect(detailQueue(rooms).map((p) => p.id)).toEqual(['d', 'b', 'e', 'a', 'c']);
  });

  it('見つけた日の分からない部屋（初回の取得の分）をいちばん先に読む', () => {
    expect(detailQueue([room('a', '2026-12-01'), room('b', null)]).map((p) => p.id)).toEqual(['b', 'a']);
  });

  it('設備が分かっている部屋と D-ROOM の部屋は入れない', () => {
    const rooms = [
      room('a', '2026-12-01', { fx: true }),
      room('b', '2026-12-01', { fx: undefined }),
      { id: 'd1', source: 'droom', fx: false, firstSeen: '2026-12-01' },
      room('c', '2026-12-01'),
    ];
    expect(detailQueue(rooms).map((p) => p.id)).toEqual(['c']);
  });
});
