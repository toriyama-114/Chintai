import { describe, expect, it } from 'vitest';
import { detailQueue, mergeDirect } from './fetch-suumo.mjs';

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

describe('別のサイトの同じ部屋をまとめる', () => {
  const base = { address: '東京都目黒区架空町2', floor: 5, rent: 176000, layout: '2LDK', area: 55.52 };
  const suumo = (id, extra = {}) => ({ id, source: 'suumo', firstSeen: null, ...base, ...extra });
  const direct = (id, source, extra = {}) => ({ id, source, firstSeen: null, ...base, ...extra });
  const collect = (...rooms) => new Map(rooms.map((p) => [p.id, p]));

  it('同じ部屋は管理会社のサイトのほうを残し、外した側の ID を別名にする', () => {
    const byId = collect(suumo('s1'), suumo('s2', { floor: 6 }));
    expect(mergeDirect(byId, [direct('h1', 'housemate'), direct('h2', 'housemate', { rent: 150000 })])).toBe(1);
    expect([...byId.keys()]).toEqual(['s2', 'h1', 'h2']);
    expect(byId.get('h1').aliases).toEqual(['s1']);
    expect(byId.get('h2').aliases).toBeUndefined();
  });

  it('今回初めて見つけた部屋は、外した側の「初めて見つけた日」を引き継ぐ', () => {
    // SUUMO で 5 日前に見つけた部屋が、ハウスメイトにも載った（今日が初めて → そのままだと「今日の新着」になる）
    const byId = collect(suumo('s1', { firstSeen: '2026-12-03' }));
    mergeDirect(byId, [direct('h1', 'housemate', { firstSeen: '2026-12-08' })]);
    expect(byId.get('h1').firstSeen).toBe('2026-12-03');

    // はじめてそのサイトを取り込む回（日付なし）でも、SUUMO 側の新着の日付は消さない
    const first = collect(suumo('s1', { firstSeen: '2026-12-03' }));
    mergeDirect(first, [direct('h1', 'housemate', { firstSeen: null })]);
    expect(first.get('h1').firstSeen).toBe('2026-12-03');

    // 外した側が「いつからあるか分からない」部屋なら、新着にはしない
    const old = collect(suumo('s1', { firstSeen: null }));
    mergeDirect(old, [direct('h1', 'housemate', { firstSeen: '2026-12-08' })]);
    expect(old.get('h1').firstSeen).toBeNull();
  });

  it('前から見つけていた部屋は、自分の「初めて見つけた日」を保つ', () => {
    const byId = collect(suumo('s9', { firstSeen: '2026-12-07' }));
    mergeDirect(byId, [direct('h1', 'housemate', { firstSeen: '2026-12-01' })], { firstSeenById: new Map([['h1', '2026-12-01']]) });
    expect(byId.get('h1')).toMatchObject({ firstSeen: '2026-12-01', aliases: ['s9'] });
  });

  it('前回までに付いた別名は、相手の掲載が消えたあとも残す', () => {
    const byId = collect();
    mergeDirect(byId, [direct('d1', 'droom')], { previous: [direct('d1', 'droom', { aliases: ['s1'] })] });
    expect(byId.get('d1').aliases).toEqual(['s1']);
  });

  it('3 つのサイトに載っている部屋は 1 件になり、別名をすべて引き継ぐ', () => {
    const byId = collect(suumo('s1', { firstSeen: '2026-12-03' }));
    mergeDirect(byId, [direct('h1', 'housemate')]);
    mergeDirect(byId, [direct('d1', 'droom')]);
    expect([...byId.keys()]).toEqual(['d1']);
    expect(byId.get('d1').aliases.sort()).toEqual(['h1', 's1']);
    expect(byId.get('d1').firstSeen).toBe('2026-12-03');
  });
});

describe('いま、ほかのサイトにも載っているか（also）', () => {
  const base = { address: '東京都目黒区架空町2', floor: 5, rent: 176000, layout: '2LDK', area: 55.52 };
  const suumo = (id, extra = {}) => ({ id, source: 'suumo', firstSeen: null, ...base, ...extra });
  const direct = (id, source, extra = {}) => ({ id, source, firstSeen: null, ...base, ...extra });
  const collect = (...rooms) => new Map(rooms.map((p) => [p.id, p]));

  it('まとめた相手のサイトを入れる。どこにも載っていなければ空にする', () => {
    const byId = collect(suumo('s1'));
    mergeDirect(byId, [direct('d1', 'droom'), direct('d2', 'droom', { floor: 2 })]);
    expect(byId.get('d1').also).toEqual(['suumo']);
    expect(byId.get('d2').also).toEqual([]);
  });

  it('相手のサイトを取り直した回に見つからなければ、別名は残して also からは外す', () => {
    // 前回は SUUMO にも載っていたが、今回の SUUMO の一覧には無い
    const before = direct('d1', 'droom', { aliases: ['s1'], also: ['suumo'] });
    const byId = collect(suumo('s9', { floor: 9 }));
    mergeDirect(byId, [direct('d1', 'droom')], { previous: [before] });
    expect(byId.get('d1')).toMatchObject({ aliases: ['s1'], also: [] });
  });

  it('相手のサイトを取り直していない回は、前回の also を引き継ぐ', () => {
    // SUUMO は前回のデータのまま（まとめた部屋はもう一覧に無い）
    const before = direct('d1', 'droom', { aliases: ['s1'], also: ['suumo'] });
    const byId = collect(suumo('s9', { floor: 9 }));
    mergeDirect(byId, [before], { previous: [before], stale: new Set(['suumo', 'droom']) });
    expect(byId.get('d1')).toMatchObject({ aliases: ['s1'], also: ['suumo'] });
  });

  it('also を持たない古いデータを引き継ぐ回は、分からないままにする（まとめた分だけは入れる）', () => {
    const old = [direct('d1', 'droom', { aliases: ['s1'] }), direct('d2', 'droom', { floor: 2, aliases: ['s2'] })];
    const byId = collect(suumo('s3', { floor: 2 }));
    mergeDirect(byId, old, { previous: old, stale: new Set(['suumo', 'droom']) });
    expect(byId.get('d1').also).toBeUndefined();
    expect(byId.get('d2')).toMatchObject({ aliases: ['s2', 's3'], also: ['suumo'] });
  });

  it('3 つのサイトに載っている部屋は、残りの 2 つを入れる', () => {
    const byId = collect(suumo('s1'));
    mergeDirect(byId, [direct('h1', 'housemate')]);
    mergeDirect(byId, [direct('d1', 'droom')]);
    expect(byId.get('d1').also.sort()).toEqual(['housemate', 'suumo']);
  });
});

describe('まとめるときに、外した側にしか無い情報を足す', () => {
  const base = { address: '東京都目黒区架空町2', floor: 5, rent: 176000, layout: '2LDK', area: 55.52 };
  const suumo = (id, extra = {}) => ({ id, source: 'suumo', firstSeen: null, features: [], twoOk: null, structure: null, direction: null, ...base, ...extra });
  const direct = (id, source, extra = {}) => ({ id, source, firstSeen: null, features: [], twoOk: null, structure: null, direction: null, ...base, ...extra });
  const collect = (...rooms) => new Map(rooms.map((p) => [p.id, p]));

  it('設備は合わせ、二人入居の可否・構造・向きは残す側に無いときだけ足す', () => {
    const byId = collect(suumo('s1', { features: ['wash', 'bt'], twoOk: true, structure: '鉄骨', direction: '南' }));
    mergeDirect(byId, [direct('b1', 'hebel', { features: ['bt', 'reheat'], structure: '重量鉄骨', direction: null })]);
    expect(byId.get('b1')).toMatchObject({ twoOk: true, structure: '重量鉄骨', direction: '南' });
    expect(byId.get('b1').features.sort()).toEqual(['bt', 'reheat', 'wash']);
    // 残す側が分かっている二人入居の可否は上書きしない
    const other = collect(suumo('s1', { twoOk: true }));
    mergeDirect(other, [direct('d1', 'droom', { twoOk: false })]);
    expect(other.get('d1').twoOk).toBe(false);
  });

  it('相手のサイトを取り直していない回は、前回足した分を引き継ぐ（取り直した回に相手が消えていれば足さない）', () => {
    const before = direct('b1', 'hebel', { features: ['bt', 'wash'], twoOk: true, aliases: ['s1'], also: ['suumo'] });
    const fresh = direct('b1', 'hebel', { features: ['bt'] });
    const kept = collect();
    mergeDirect(kept, [fresh], { previous: [before], stale: new Set(['suumo']) });
    expect(kept.get('b1')).toMatchObject({ features: ['bt', 'wash'], twoOk: true, also: ['suumo'] });
    const reread = collect();
    mergeDirect(reread, [fresh], { previous: [before] });
    expect(reread.get('b1')).toMatchObject({ features: ['bt'], twoOk: null, also: [] });
  });
});

describe('同じ部屋が SUUMO に複数載っているとき', () => {
  const base = { address: '東京都目黒区架空町2', floor: 5, rent: 176000, layout: '2LDK', area: 55.52 };
  const suumo = (id, extra = {}) => ({ id, source: 'suumo', firstSeen: null, features: [], ...base, ...extra });

  it('1 回で全部まとめ、いちばん早い「初めて見つけた日」を引き継ぐ', () => {
    const byId = new Map([suumo('s1', { firstSeen: '2026-12-05', features: ['wash'] }), suumo('s2', { firstSeen: '2026-12-02', features: ['al'] }), suumo('s3', { floor: 6 })].map((p) => [p.id, p]));
    expect(mergeDirect(byId, [{ id: 'b1', source: 'hebel', firstSeen: null, features: [], ...base }])).toBe(1);
    expect([...byId.keys()]).toEqual(['s3', 'b1']);
    expect(byId.get('b1')).toMatchObject({ aliases: ['s1', 's2'], also: ['suumo'], firstSeen: '2026-12-02' });
    expect(byId.get('b1').features.sort()).toEqual(['al', 'wash']);
  });
});
