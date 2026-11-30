import { describe, expect, it } from 'vitest';
import { PROPERTIES } from '../data/properties';
import { ALL_STATIONS, LINES, STATION_WARD, WARDS } from '../data/stations';
import { travelTimesFrom } from '../data/transit';
import { DEFAULTS, chips, cleared, fromParams, search, splitRent, toParams, type Conditions } from './conditions';

describe('駅データ', () => {
  it('すべての駅に市区町村が割り当てられている', () => {
    const missing = ALL_STATIONS.filter((s) => !STATION_WARD.has(s));
    expect(missing).toEqual([]);
  });

  it('市区町村に書いた駅はすべて路線上に存在し、重複がない', () => {
    const listed = WARDS.flatMap((w) => w.stations);
    expect(listed.filter((s) => !ALL_STATIONS.includes(s))).toEqual([]);
    expect(listed.filter((s, i) => listed.indexOf(s) !== i)).toEqual([]);
  });

  it('路線IDが重複していない', () => {
    expect(new Set(LINES.map((l) => l.id)).size).toBe(LINES.length);
  });
});

describe('所要時間', () => {
  it('全駅が互いに到達できる', () => {
    expect(travelTimesFrom('新宿').size).toBe(ALL_STATIONS.length);
  });

  it('主な区間が現実に近い時間になる', () => {
    const from = travelTimesFrom('新宿');
    expect(from.get('新宿')).toBe(0);
    expect(from.get('渋谷')).toBeGreaterThanOrEqual(5);
    expect(from.get('渋谷')).toBeLessThanOrEqual(9);
    expect(from.get('東京')).toBeGreaterThanOrEqual(11);
    expect(from.get('東京')).toBeLessThanOrEqual(17);
    expect(from.get('吉祥寺')).toBeGreaterThanOrEqual(13);
    expect(from.get('吉祥寺')).toBeLessThanOrEqual(22);
  });

  it('往復で同じ時間になる', () => {
    expect(travelTimesFrom('渋谷').get('大手町')).toBe(travelTimesFrom('大手町').get('渋谷'));
  });
});

describe('物件データ', () => {
  it('毎回同じ内容で、IDが一意', () => {
    expect(PROPERTIES.length).toBeGreaterThan(1500);
    expect(new Set(PROPERTIES.map((p) => p.id)).size).toBe(PROPERTIES.length);
  });

  it('賃料が現実的な範囲に収まる', () => {
    for (const p of PROPERTIES) {
      expect(p.rent).toBeGreaterThanOrEqual(45000);
      expect(p.rent).toBeLessThan(900000);
    }
  });
});

describe('URL との相互変換', () => {
  const full: Conditions = {
    ...DEFAULTS,
    areas: ['目黒区', '世田谷区'],
    stations: ['学芸大学', '祖師ヶ谷大蔵'],
    rentMin: 10,
    rentMax: 18,
    inclFee: true,
    layouts: ['1ldk', '2dk', '2ldk'],
    walk: 10,
    areaMin: 40,
    areaMax: 70,
    age: 20,
    types: ['mansion', 'apartment'],
    structures: ['rc'],
    twoOnly: false,
    features: ['bt', 'sink', 'nokey'],
    newDays: 7,
    commuteA: { station: '渋谷', max: 30 },
    commuteB: { station: '大手町', max: null },
    split: 60,
    sort: 'fair',
  };

  it('すべての条件が往復で保たれる', () => {
    const url = toParams(full).toString();
    expect(fromParams(new URLSearchParams(url))).toEqual(full);
  });

  it('条件なしなら URL は空で、既定値に戻る', () => {
    expect(toParams(DEFAULTS).toString()).toBe('');
    expect(fromParams(new URLSearchParams(''))).toEqual(DEFAULTS);
  });

  it('不正な値は無視する', () => {
    const c = fromParams(new URLSearchParams('ar=存在しない区&st=どこか&rl=abc&wk=999&c1=なぞ駅~30&so=zzz&f=bogus&sp=500'));
    expect(c).toEqual(DEFAULTS);
  });

  it('下限と上限が逆なら入れ替える', () => {
    const c = fromParams(new URLSearchParams('rl=20&rh=10'));
    expect([c.rentMin, c.rentMax]).toEqual([10, 20]);
  });

  it('通勤先がないのに通勤時間順が指定されたらおすすめ順に戻す', () => {
    expect(fromParams(new URLSearchParams('so=commute')).sort).toBe('rec');
  });
});

describe('検索', () => {
  it('既定では二人入居可の物件だけが出る', () => {
    const hits = search(DEFAULTS);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h.p.twoOk)).toBe(true);
    expect(search({ ...DEFAULTS, twoOnly: false }).length).toBe(PROPERTIES.length);
  });

  it('賃料・間取り・駅徒歩・こだわり条件で絞り込める', () => {
    const c: Conditions = { ...DEFAULTS, rentMax: 15, layouts: ['1ldk', '2dk'], walk: 10, features: ['bt', 'f2'] };
    const hits = search(c);
    expect(hits.length).toBeGreaterThan(0);
    for (const { p } of hits) {
      expect(p.rent).toBeLessThanOrEqual(150000);
      expect(['1LDK', '2DK']).toContain(p.layout);
      expect(p.access[0].walk).toBeLessThanOrEqual(10);
      expect(p.features).toEqual(expect.arrayContaining(['bt', 'f2']));
      expect(p.floor).toBeGreaterThanOrEqual(2);
    }
  });

  it('管理費込みにすると賃料＋管理費で判定する', () => {
    const base = search({ ...DEFAULTS, rentMax: 12 }).length;
    const incl = search({ ...DEFAULTS, rentMax: 12, inclFee: true });
    expect(incl.length).toBeLessThan(base);
    expect(incl.every((h) => h.p.rent + h.p.fee <= 120000)).toBe(true);
  });

  it('エリアと駅は「どちらかに当てはまる」物件を返す', () => {
    const hits = search({ ...DEFAULTS, areas: ['目黒区'], stations: ['吉祥寺'] });
    expect(hits.some((h) => h.p.ward === '目黒区')).toBe(true);
    expect(hits.some((h) => h.p.access.some((a) => a.station === '吉祥寺'))).toBe(true);
    expect(hits.every((h) => h.p.ward === '目黒区' || h.p.access.some((a) => a.station === '吉祥寺'))).toBe(true);
  });

  it('ふたりの通勤時間の上限をどちらも満たす物件だけを返す', () => {
    const c: Conditions = {
      ...DEFAULTS,
      commuteA: { station: '渋谷', max: 20 },
      commuteB: { station: '大手町', max: 30 },
      sort: 'commute',
    };
    const hits = search(c);
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) {
      expect(h.a).toBeLessThanOrEqual(20);
      expect(h.b).toBeLessThanOrEqual(30);
    }
    const totals = hits.map((h) => h.a! + h.b!);
    expect(totals).toEqual([...totals].sort((x, y) => x - y));
  });

  it('上限なしの通勤先は絞り込まずに時間だけ付ける', () => {
    const hits = search({ ...DEFAULTS, commuteA: { station: '新宿', max: null } });
    expect(hits.length).toBe(search(DEFAULTS).length);
    expect(hits.every((h) => typeof h.a === 'number' && h.b === null)).toBe(true);
  });

  it('賃料が安い順に並ぶ', () => {
    const totals = search({ ...DEFAULTS, sort: 'cheap' }).map((h) => h.p.rent + h.p.fee);
    expect(totals).toEqual([...totals].sort((x, y) => x - y));
  });
});

describe('条件チップ', () => {
  it('チップを外すとその条件だけが解除される', () => {
    const c: Conditions = { ...DEFAULTS, walk: 10, layouts: ['1ldk'], commuteA: { station: '渋谷', max: 30 } };
    const list = chips(c);
    expect(list.map((x) => x.key)).toEqual(['commuteA', 'layout', 'walk', 'two']);
    const next = list.find((x) => x.key === 'walk')!.remove(c);
    expect(next).toEqual({ ...c, walk: null });
  });

  it('すべて解除しても負担割合は残る', () => {
    expect(cleared({ ...DEFAULTS, walk: 5, split: 60, sort: 'commute' })).toEqual({ ...DEFAULTS, split: 60 });
  });
});

describe('家賃の負担', () => {
  it('ふたりの負担の合計が賃料＋管理費になる', () => {
    const p = PROPERTIES[0];
    for (const split of [30, 50, 65]) {
      const s = splitRent(p, split);
      expect(s.a + s.b).toBe(p.rent + p.fee);
    }
  });
});
