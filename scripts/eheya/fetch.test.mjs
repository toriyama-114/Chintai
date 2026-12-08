import { beforeEach, describe, expect, it, vi } from 'vitest';

// ファイルと通信を差し替えて、取得の流れ全体（検索 → 重複の除外 → 詳細 → 保存）を確かめる
const state = vi.hoisted(() => ({ files: new Map(), pages: new Map(), seen: [] }));

vi.mock('node:fs/promises', () => ({
  mkdir: async () => {},
  readFile: async (path) => {
    const key = String(path).replace(/\\/g, '/').split('/').pop();
    if (!state.files.has(key)) throw new Error('ENOENT');
    return state.files.get(key);
  },
  writeFile: async (path, body) => {
    state.files.set(String(path).replace(/\\/g, '/').split('/').pop(), body);
  },
}));

vi.mock('../suumo/client.mjs', async (original) => {
  const real = await original();
  return {
    ...real,
    createClient: () => ({
      get: async (path) => {
        state.seen.push(path);
        const body = state.pages.get(path);
        if (body instanceof Error) throw body;
        if (body == null) throw new real.NotFoundError(`HTTP 404: ${path}`);
        return body;
      },
    }),
  };
});

const { buildEheyaListPath, fetchEheya } = await import('./fetch.mjs');
const { BlockedError } = await import('../suumo/client.mjs');
const { building, detailPage, linePage, listPage, listing } = await import('./fixtures.mjs');

const config = { rentMax: 20, layouts: ['2LDK'], areaMin: 30, features: ['bt'], eheyaDetailsPerRun: 1 };
const areas = [{ name: '目黒区' }];
const id = (n) => `30000000000000${n}000001`;
const detailPath = (n) => `/detail/${id(n)}/`;
const saved = () => JSON.parse(state.files.get('eheya-details.json'));

/** いつもの検索結果: 中目黒（駅コード 100 と 200）に、1〜7 の掲載がある */
function setPages() {
  state.pages.clear();
  state.pages.set('/tokyo/line/', linePage());
  state.pages.set(
    buildEheyaListPath('100', config, 1),
    listPage(
      [
        building([
          listing({ propertyFullId: id(1), roomNumber: null }),
          // 1 と同じ部屋を別の会社が載せている（部屋番号あり）
          listing({ propertyFullId: id(2) }),
          // ほかのサイトにも載っている部屋（4 階）
          listing({ propertyFullId: id(3), floor: '4階', roomNumber: '401号室' }),
          // 前回までに取り込んだ部屋（5 階）。ほかのサイトにも載っている
          listing({ propertyFullId: id(4), floor: '5階', roomNumber: '501号室' }),
          // 賃料が条件の外
          listing({ propertyFullId: id(6), price: { number: 210000, unit: 'YEN' } }),
        ]),
        // 取得するエリアの外
        building([listing({ propertyFullId: id(5) })], { address: '神奈川県川崎市中原区架空町１丁目' }),
      ],
      { totalCount: 21 },
    ),
  );
  state.pages.set(buildEheyaListPath('100', config, 2), listPage([building([listing({ propertyFullId: id(7), floor: '2階', roomNumber: '201号室' })], { code: 'B000000002', name: '架空ハイツ' })], { offset: 20, totalCount: 21 }));
  // 同じ名前の別の駅コードには、同じ掲載がもう一度出てくる
  state.pages.set(buildEheyaListPath('200', config, 1), listPage([building([listing({ propertyFullId: id(2) })])]));
  state.pages.set(detailPath(2), detailPage({ propertyFullId: id(2) }));
  state.pages.set(detailPath(7), detailPage({ propertyFullId: id(7), roomNumber: '201号室' }));
}

const run = (over = {}) =>
  fetchEheya({
    config,
    stations: ['中目黒', '架空駅'],
    areas,
    firstSeenOf: () => '2026-12-08',
    known: new Set([`e${id(4)}`]),
    isListed: (room) => room.floor >= 4,
    log: (line) => state.log.push(line),
    ...over,
  });

describe('いい部屋ネットの取得', () => {
  beforeEach(() => {
    state.files.clear();
    state.seen.length = 0;
    state.log = [];
    setPages();
    // 前回までに取り込んだ部屋の詳細は保存済み
    state.files.set('eheya-details.json', JSON.stringify({ details: { [`e${id(4)}`]: { access: [{ line: '東横線', station: '中目黒', walk: 8 }], room: '501', floors: 5, structure: '鉄筋コンクリート', direction: '南', twoOk: null, moveIn: null, features: ['bt'], rent: 150000, fetchedAt: new Date().toISOString() } }, waiting: {} }));
  });

  it('ほかのサイトに無い部屋だけを取り込み、詳細は上限までしか読まない', async () => {
    const out = await run();
    // 2: 新しい部屋（部屋番号のある掲載を残す） / 4: 前回までに取り込んだ部屋（保存済みの詳細を使う）
    expect(out.map((p) => p.id)).toEqual([`e${id(2)}`, `e${id(4)}`]);
    expect(out[0]).toMatchObject({ source: 'eheya', ward: '目黒区', room: '301', twoOk: true, firstSeen: '2026-12-08' });
    expect(out[0].access).toHaveLength(3);
    // 読んだのは、路線の一覧・検索結果 3 ページ・詳細 1 件だけ
    expect(state.seen).toEqual(['/tokyo/line/', buildEheyaListPath('100', config, 1), buildEheyaListPath('100', config, 2), buildEheyaListPath('200', config, 1), detailPath(2)]);
    // 7 は詳細の上限であふれたので、見つけた日を覚えておいて次の回に読む
    expect(Object.keys(saved().details)).toEqual([`e${id(2)}`, `e${id(4)}`]);
    expect(saved().waiting).toEqual({ [`e${id(7)}`]: '2026-12-08' });
    expect(state.log.join('\n')).toContain('駅の一覧に無い駅は取得しません: 架空駅');
  });

  it('次の回は、あふれた部屋だけ詳細を読み、初めて見つけた日の日付で載せる', async () => {
    await run();
    state.seen.length = 0;
    const out = await run({ firstSeenOf: () => '2026-12-09', known: new Set([`e${id(2)}`, `e${id(4)}`]) });
    expect(out.map((p) => [p.id, p.firstSeen])).toEqual([
      [`e${id(2)}`, '2026-12-09'],
      [`e${id(4)}`, '2026-12-09'],
      [`e${id(7)}`, '2026-12-08'],
    ]);
    expect(state.seen.filter((path) => path.startsWith('/detail/'))).toEqual([detailPath(7)]);
    expect(saved().waiting).toEqual({});
  });

  it('賃料が変わった部屋は、詳細を読み直す', async () => {
    const details = saved();
    details.details[`e${id(4)}`].rent = 140000;
    state.files.set('eheya-details.json', JSON.stringify(details));
    state.pages.set(detailPath(4), detailPage({ propertyFullId: id(4), roomNumber: '501号室' }));
    const out = await run({ config: { ...config, eheyaDetailsPerRun: 10 } });
    expect(out.map((p) => p.id)).toEqual([`e${id(2)}`, `e${id(4)}`, `e${id(7)}`]);
    expect(state.seen.filter((path) => path.startsWith('/detail/'))).toEqual([detailPath(2), detailPath(4), detailPath(7)]);
    expect(saved().details[`e${id(4)}`].rent).toBe(150000);
  });

  it('募集が終わっていた部屋は載せない。詳細でアクセスを断られたら、そこでやめて保存済みの分を使う', async () => {
    state.pages.delete(detailPath(2));
    state.pages.set(detailPath(7), new BlockedError('HTTP 403'));
    const out = await run({ config: { ...config, eheyaDetailsPerRun: 10 } });
    expect(out.map((p) => p.id)).toEqual([`e${id(4)}`]);
    expect(saved().waiting).toEqual({ [`e${id(7)}`]: '2026-12-08' });
    expect(state.log.join('\n')).toContain('詳細の取得を途中でやめました');
  });

  it('最寄り駅が別の駅の部屋は載せない（詳細は保存して、次の回に読み直さない）', async () => {
    // 2 の部屋は、祐天寺のほうが近い
    const far = [
      { type: 'TRAIN_WALKING', lineStation: { line: { name: '東横線' }, station: { name: '祐天寺駅' } }, walkingMinutesFromStation: 5 },
      { type: 'TRAIN_WALKING', lineStation: { line: { name: '東横線' }, station: { name: '中目黒駅' } }, walkingMinutesFromStation: 9 },
    ];
    state.pages.set(detailPath(2), detailPage({ propertyFullId: id(2), transportations: far }));
    const out = await run({ config: { ...config, eheyaDetailsPerRun: 10 } });
    expect(out.map((p) => p.id)).toEqual([`e${id(4)}`, `e${id(7)}`]);
    expect(state.log.join(' ')).toContain('最寄り駅が別の駅の 1 部屋は除外');
    state.seen.length = 0;
    await run({ config: { ...config, eheyaDetailsPerRun: 10 } });
    expect(state.seen.filter((path) => path.startsWith('/detail/'))).toEqual([]);
  });

  it('検索結果でアクセスを断られたら、取得を中止する', async () => {
    state.pages.set(buildEheyaListPath('100', config, 2), new BlockedError('HTTP 429'));
    await expect(run()).rejects.toThrow('HTTP 429');
  });

  it('駅が無ければ、何も読まない', async () => {
    expect(await run({ stations: [] })).toEqual([]);
    expect(state.seen).toEqual([]);
  });
});
