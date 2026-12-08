import { describe, expect, it } from 'vitest';
import { dataset, fromRaw, setDataset, truncationNote, type FetchScope } from '../data/dataset';
import type { Property } from '../data/properties';
import { ALL_STATIONS, LINES, WARDS, canonicalStation, lineByName } from '../data/stations';
import { travelTimesFrom } from '../data/transit';
import { DEFAULTS, chips, cleared, fromParams, hasConditionParams, initialCost, isOnSuumo, search, toParams, type Conditions, structGroup } from './conditions';

// テストでは、テスト用の物件データが入っている（src/test-setup.ts）
const PROPERTIES = dataset().properties;

describe('駅データ', () => {
  it('物件データの駅名の表記ゆれを吸収する', () => {
    expect(canonicalStation('祖師ケ谷大蔵')).toBe('祖師ヶ谷大蔵');
    expect(canonicalStation('自由ヶ丘駅')).toBe('自由が丘');
    expect(canonicalStation('四ッ谷')).toBe('四ツ谷');
    expect(canonicalStation('どこにもない')).toBeNull();
  });

  it('物件データの路線名から路線を引ける', () => {
    expect(lineByName('ＪＲ山手線')?.id).toBe('jy');
    expect(lineByName('ＪＲ中央線')?.id).toBe('jc');
    expect(lineByName('ＪＲ総武線')?.id).toBe('jb');
    expect(lineByName('小田急線')?.id).toBe('oh');
    expect(lineByName('東京メトロ丸ノ内線')?.id).toBe('m');
    expect(lineByName('東武伊勢崎線')?.id).toBe('ts');
    // 会社名を省いた書き方（D-ROOM）
    expect(lineByName('山手線')?.id).toBe('jy');
    expect(lineByName('総武中央線')?.id).toBe('jb');
    expect(lineByName('東横線')?.id).toBe('ty');
    expect(lineByName('大江戸線')?.id).toBe('e');
    expect(lineByName('井の頭線')?.id).toBe('in');
    expect(lineByName('なぞの線')).toBeUndefined();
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
    const c = fromParams(new URLSearchParams('ar=存在しない区&st=どこか&rl=abc&wk=999&c1=なぞ駅~30&so=zzz&f=bogus&sp=60'));
    expect(c).toEqual(DEFAULTS);
  });

  it('下限と上限が逆なら入れ替える', () => {
    const c = fromParams(new URLSearchParams('rl=20&rh=10'));
    expect([c.rentMin, c.rentMax]).toEqual([10, 20]);
  });

  it('URL に検索条件が含まれているかを見分ける', () => {
    expect(hasConditionParams(new URLSearchParams(''))).toBe(false);
    // 物件ページや表示の切り替えだけなら、条件付きとは扱わない
    expect(hasConditionParams(new URLSearchParams('room=s1&v=fav&ids=s1.s2'))).toBe(false);
    expect(hasConditionParams(new URLSearchParams('so=cheap'))).toBe(true);
    expect(hasConditionParams(new URLSearchParams('room=s1&c1=渋谷'))).toBe(true);
    // toParams が出すキーは、すべて条件として認識される
    for (const key of toParams(full).keys()) expect(hasConditionParams(new URLSearchParams(`${key}=x`))).toBe(true);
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

  it('すべて解除すると並び順だけが残る', () => {
    expect(cleared({ ...DEFAULTS, walk: 5, sort: 'cheap' })).toEqual({ ...DEFAULTS, sort: 'cheap' });
    expect(cleared({ ...DEFAULTS, walk: 5, sort: 'commute' })).toEqual(DEFAULTS);
  });
});

describe('費用', () => {
  it('初期費用の合計は内訳の合計と一致する', () => {
    const cost = initialCost(PROPERTIES[0]);
    expect(cost.total).toBe(cost.items.reduce((sum, [, amount]) => sum + amount, 0));
    expect(cost.total).toBeGreaterThan(PROPERTIES[0].rent);
  });
});

describe('実データ', () => {
  const raw = (over: Partial<Property> & { firstSeen?: string | null }) => ({
    id: 's1',
    source: 'suumo' as const,
    url: 'https://example.com/1',
    plan: null,
    image: null,
    name: 'テスト物件',
    room: '',
    ward: '目黒区',
    address: '東京都目黒区架空町1',
    access: [{ line: 'ＪＲ山手線', station: '恵比寿', walk: 8 }],
    rent: 150000,
    fee: 10000,
    deposit: 150000,
    keyMoney: 0,
    layout: '1LDK' as const,
    layoutLabel: '1SLDK',
    area: 40,
    age: 10,
    type: 'mansion' as const,
    structure: null,
    floor: 3,
    floors: 5,
    direction: null,
    twoOk: null,
    features: ['f2', 'nokey'],
    firstSeen: null,
    ...over,
  });

  const data = fromRaw(
    {
      source: 'suumo',
      updatedAt: '2026-11-30T00:00:00.000Z',
      areas: [{ name: '目黒区', pages: 1, total: 3, truncated: false }],
      conditions: { rentMin: null, rentMax: 20, inclFee: false, layouts: [], walkMax: null, areaMin: null, areaMax: null, ageMax: null, types: [], features: ['bt'] },
      properties: [
        raw({ id: 's1', firstSeen: '2026-11-29' }),
        raw({ id: 's2', twoOk: false, rent: 120000, access: [{ line: '東急東横線', station: '祖師ケ谷大蔵', walk: 5 }] }),
        raw({ id: 's3', twoOk: true, rent: 180000, access: [{ line: 'どこかの線', station: '知らない駅', walk: 3 }] }),
      ],
    },
    Date.parse('2026-11-30T12:00:00.000Z'),
  );
  const list = data.properties;

  it('初めて見つけた日から日数を出し、分からなければ null にする', () => {
    expect(list.map((p) => p.daysAgo)).toEqual([1, null, null]);
    expect(data.caps.newDays).toBe(true);
  });

  it('絞り込みに出すのは、全物件について分かる条件だけ', () => {
    expect(data.caps.twoOkComplete).toBe(false);
    expect(data.caps.structure).toBe(false);
    expect([...data.caps.features].sort()).toEqual(['f2', 'nodep', 'nokey', 'top']);
    expect(data.wards).toEqual([{ name: '目黒区', group: '東京都', count: 3 }]);
  });

  it('二人入居は「不可」と分かった物件だけを除き、未確認は残す', () => {
    expect(search(DEFAULTS, list).map((h) => h.p.id).sort()).toEqual(['s1', 's3']);
    expect(search({ ...DEFAULTS, twoOnly: false }, list)).toHaveLength(3);
  });

  it('表記の違う駅名でも通勤時間を出し、路線網に無い駅は不明にする', () => {
    const hits = search({ ...DEFAULTS, twoOnly: false, commuteA: { station: '新宿', max: null } }, list);
    const byId = new Map(hits.map((h) => [h.p.id, h.a]));
    expect(byId.get('s1')).toBeGreaterThan(8);
    expect(Number.isFinite(byId.get('s2')!)).toBe(true);
    expect(byId.get('s3')).toBe(Infinity);
    // 上限を付けると、時間が分からない物件は外れる
    const limited = search({ ...DEFAULTS, twoOnly: false, commuteA: { station: '新宿', max: 60 } }, list);
    expect(limited.map((h) => h.p.id)).not.toContain('s3');
  });

  it('敷金・礼金は金額で持ち、初期費用にそのまま入る', () => {
    const cost = initialCost(list[0]);
    expect(cost.items.slice(0, 2)).toEqual([
      ['敷金', 150000],
      ['礼金', 0],
    ]);
    expect(search({ ...DEFAULTS, features: ['nokey'] }, list)).toHaveLength(2);
  });
});

describe('取得を打ち切ったエリアの注記', () => {
  const scope = (flags: boolean[]): FetchScope => ({
    areas: flags.map((truncated, i) => ({ name: `エリア${i + 1}`, pages: 1, total: 100, truncated })),
    conditions: { rentMin: null, rentMax: null, inclFee: false, layouts: [], walkMax: null, areaMin: null, areaMax: null, ageMax: null, types: [], features: [] },
    scanned: {},
    planned: [],
  });

  it('打ち切りが無ければ何も出さない', () => {
    expect(truncationNote(null)).toBe('');
    expect(truncationNote(scope([false, false]))).toBe('');
  });

  it('少なければエリア名を並べる', () => {
    expect(truncationNote(scope([true, false, true]))).toBe('エリア1・エリア3は件数が多く、一部だけ取得しています。');
  });

  it('多ければ件数だけにする', () => {
    const flags = Array.from({ length: 23 }, (_, i) => i !== 0);
    expect(truncationNote(scope(flags))).toBe('23エリア中22エリアは件数が多く、一部だけ取得しています。');
  });
});

describe('別のサイトの同じ部屋をまとめた物件', () => {
  it('まとめられた側の ID からも引ける', () => {
    const base = dataset().properties[0];
    const data = fromRaw(
      {
        source: 'suumo',
        updatedAt: '2026-11-30T00:00:00.000Z',
        areas: [],
        conditions: { rentMin: null, rentMax: null, inclFee: false, layouts: [], walkMax: null, areaMin: null, areaMax: null, ageMax: null, types: [], features: [] },
        properties: [
          { ...base, id: 'd100', source: 'droom', url: 'https://example.com/d100', aliases: ['s000000000100'], firstSeen: null },
          { ...base, id: 's000000000200', source: 'suumo', firstSeen: null },
        ],
      },
      Date.parse('2026-11-30T12:00:00.000Z'),
    );
    expect(data.byId.get('d100')?.id).toBe('d100');
    expect(data.byId.get('s000000000100')?.id).toBe('d100');
    expect(data.byId.get('s000000000200')?.source).toBe('suumo');
    expect(data.byId.has('s000000000999')).toBe(false);
    // 件数は 2 件のまま（別名は物件を増やさない）
    expect(data.properties).toHaveLength(2);
  });
});

describe('絞り込みに出すこだわり条件（実データ）', () => {
  const raw = (featureScan?: Record<string, string>) => ({
    source: 'suumo' as const,
    updatedAt: '2026-12-01T00:00:00.000Z',
    areas: [],
    conditions: { rentMin: null, rentMax: null, inclFee: false, layouts: [], walkMax: null, areaMin: null, areaMax: null, ageMax: null, types: [], features: ['bt'] },
    ...(featureScan ? { featureScan } : {}),
    properties: [
      { ...dataset().properties[0], id: 's000000000001', source: 'suumo' as const, features: ['bt', 'al'], firstSeen: null },
      { ...dataset().properties[0], id: 's000000000002', source: 'suumo' as const, features: ['bt'], firstSeen: null },
    ],
  });

  it('調べ終えた設備は選べるようになる（取得時に固定した条件と、知らない ID は出さない）', () => {
    const data = fromRaw(raw({ al: '2026-12-01T01:00:00.000Z', wash: '2026-12-01T02:00:00.000Z', bt: '2026-12-01T03:00:00.000Z', unknown: 'x' }));
    expect([...data.caps.features].sort()).toEqual(['al', 'f2', 'nodep', 'nokey', 'top', 'wash']);
    expect(search({ ...DEFAULTS, twoOnly: false, features: ['al'] }, data.properties).map((h) => h.p.id)).toEqual(['s000000000001']);
  });

  it('調べる予定でまだ調べていない設備は「準備中」として選べるが、絞り込みには効かない', () => {
    const data = fromRaw({ ...raw({ al: '2026-12-01T01:00:00.000Z' }), scanFeatures: ['al', 'pet', 'bt'] });
    // 調べ終えた al は使える。pet は準備中。取得時に固定した bt と、予定に無い ac はどちらでもない
    expect(data.caps.features.has('al')).toBe(true);
    expect([...data.caps.pending]).toEqual(['pet']);

    const saved = dataset();
    setDataset(data);
    try {
      // 準備中の条件は URL や共有ボードに保存できる。予定に無い条件は落とす
      const c = fromParams(new URLSearchParams('f=al.pet.ac&two=0'));
      expect(c.features).toEqual(['al', 'pet']);
      expect(toParams(c).get('f')).toBe('al.pet');
      // 絞り込みに効くのは al だけ（pet を持つ物件が無くても 0 件にならない）
      expect(search(c).map((h) => h.p.id)).toEqual(['s000000000001']);
      expect(search({ ...c, features: ['pet'] })).toHaveLength(2);
      // 設定中の条件の表示では、準備中と分かるようにする
      expect(chips(c).map((x) => x.label)).toEqual(['オートロック', 'ペット相談可（準備中）']);
    } finally {
      setDataset(saved);
    }
  });
});

describe('建物の構造', () => {
  it('サイトごとに違う表記を、鉄筋系・鉄骨系・木造に分ける', () => {
    for (const s of ['鉄筋系', '鉄筋コン', '鉄骨鉄筋', '鉄筋コンクリート造', '鉄骨鉄筋コンクリート造', 'RC', 'SRC']) expect(structGroup(s)).toBe('rc');
    for (const s of ['鉄骨系', '鉄骨', '軽量鉄骨', '鉄骨造', '軽量鉄骨造', '気泡コン']) expect(structGroup(s)).toBe('steel');
    expect(structGroup('木造')).toBe('wood');
    expect(structGroup('ブロック・その他')).toBe('other');
    expect(structGroup(null)).toBe(null);
  });
});

describe('掲載元での絞り込み', () => {
  const base = dataset().properties[0];
  const data = fromRaw(
    {
      source: 'suumo',
      updatedAt: '2026-12-08T00:00:00.000Z',
      areas: [],
      conditions: { rentMin: null, rentMax: null, inclFee: false, layouts: [], walkMax: null, areaMin: null, areaMax: null, ageMax: null, types: [], features: [] },
      properties: [
        { ...base, id: 's000000000001', source: 'suumo', firstSeen: null },
        // SUUMO にも載っていて、D-ROOM の掲載にまとめた部屋
        { ...base, id: 'd100', source: 'droom', url: 'https://example.com/d100', aliases: ['s000000000100'], also: ['suumo'], firstSeen: null },
        // D-ROOM にしか無い部屋（以前は SUUMO にも載っていたので、別名だけ残っている）
        { ...base, id: 'd200', source: 'droom', url: 'https://example.com/d200', aliases: ['s000000000200'], also: [], firstSeen: null },
        // いい部屋ネットにしか無い部屋
        { ...base, id: 'e300000000000001000001', source: 'eheya', url: 'https://example.com/e1', firstSeen: null },
        // いい部屋ネットから取り込んだあとで、SUUMO にも載った部屋（also の無い古いデータ: 別名から推し量る）
        { ...base, id: 'e300000000000002000001', source: 'eheya', url: 'https://example.com/e2', aliases: ['s000000000300'], firstSeen: null },
      ],
    },
    Date.parse('2026-12-08T12:00:00.000Z'),
  );
  const ids = (c: Partial<Conditions>) =>
    search({ ...DEFAULTS, twoOnly: false, ...c }, data.properties)
      .map((h) => h.p.id)
      .sort();

  it('選んだ掲載元の部屋だけにする（選ばなければすべて）', () => {
    expect(ids({})).toHaveLength(5);
    expect(ids({ sources: ['droom'] })).toEqual(['d100', 'd200']);
    expect(ids({ sources: ['droom', 'eheya'] })).toEqual(['d100', 'd200', 'e300000000000001000001', 'e300000000000002000001']);
    expect(ids({ sources: ['housemate'] })).toEqual([]);
  });

  it('SUUMO に載っていない部屋だけにできる（SUUMO の同じ部屋をまとめた物件は外す）', () => {
    expect(data.properties.map(isOnSuumo)).toEqual([true, true, false, false, true]);
    expect(ids({ offSuumo: true })).toEqual(['d200', 'e300000000000001000001']);
    expect(ids({ offSuumo: true, sources: ['droom'] })).toEqual(['d200']);
    expect(ids({ offSuumo: true, sources: ['suumo'] })).toEqual([]);
  });

  it('URL に載せて、同じ条件に戻せる', () => {
    const c: Conditions = { ...DEFAULTS, sources: ['eheya', 'droom'], offSuumo: true };
    const q = toParams(c);
    expect(q.get('src')).toBe('eheya.droom');
    expect(q.get('ns')).toBe('1');
    expect(hasConditionParams(q)).toBe(true);
    // 知らない掲載元は落とす。順番は画面の並びにそろえる
    expect(fromParams(new URLSearchParams('src=eheya.unknown.droom&ns=1'))).toMatchObject({ sources: ['droom', 'eheya'], offSuumo: true });
    expect(fromParams(new URLSearchParams(''))).toMatchObject({ sources: [], offSuumo: false });
    expect(toParams(DEFAULTS).has('src')).toBe(false);
    expect(toParams(DEFAULTS).has('ns')).toBe(false);
  });

  it('設定中の条件として表示して、1 つずつ外せる', () => {
    const c: Conditions = { ...DEFAULTS, twoOnly: false, sources: ['droom', 'eheya'], offSuumo: true };
    const list = chips(c);
    expect(list.map((x) => x.label)).toEqual(['D-ROOM', 'いい部屋ネット', 'SUUMO に無い部屋']);
    expect(list.every((x) => x.section === 'source')).toBe(true);
    expect(list[0].remove(c).sources).toEqual(['eheya']);
    expect(list[2].remove(c).offSuumo).toBe(false);
    expect(cleared(c)).toMatchObject({ sources: [], offSuumo: false });
  });
});
