import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fromRaw } from '../../src/data/dataset.ts';
import { compactDataset } from '../compact.mjs';
import { building, citiesPage, detailPage, listPage, page, room } from './fixtures.mjs';
import { nuxtData, parseRehouseAccess, parseRehouseCities, parseRehouseDetail, parseRehouseList, unflatten } from './parse.mjs';

// ファイルと通信を差し替えて、取得の流れ全体も確かめる
const state = vi.hoisted(() => ({ files: new Map(), pages: new Map(), seen: [], log: [] }));
const key = (path) => String(path).replace(/\\/g, '/').split('/').pop();
vi.mock('node:fs/promises', () => ({
  mkdir: async () => {},
  readFile: async (path) => {
    if (!state.files.has(key(path))) throw new Error('ENOENT');
    return state.files.get(key(path));
  },
  writeFile: async (path, body) => {
    state.files.set(key(path), body);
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
        if (body == null) throw new real.NotFoundError(`HTTP 404: ${path}`);
        return body;
      },
    }),
  };
});
const { fetchRehouse, rehouseListPath, toRehouseProperty } = await import('./fetch.mjs');

const NOW = new Date('2026-12-08T00:00:00+09:00');

describe('三井のリハウスのページの解析', () => {
  it('埋め込みデータ（値の参照を番号で持つ配列）を元に戻す', () => {
    expect(unflatten([['Reactive', 1], { a: 2, b: 3 }, 'x', [4, 4], 5])).toEqual({ a: 'x', b: [5, 5] });
    expect(nuxtData(page({ v: [1, { w: 'y' }] }))).toEqual({ data: { v: [1, { w: 'y' }] } });
    expect(() => nuxtData('<html>メンテナンス中</html>')).toThrow('埋め込まれたデータがありません');
  });

  it('市区町村の一覧を、埋め込みデータからもリンクからも読む', () => {
    expect(parseRehouseCities(listPage([]))).toEqual([{ code: '13110', name: '目黒区', count: 12 }]);
    expect(parseRehouseCities(citiesPage([['13110', '目黒区', 12], ['13112', '世田谷区', 3]]))).toEqual([
      { code: '13110', name: '目黒区', count: 12 },
      { code: '13112', name: '世田谷区', count: 3 },
    ]);
  });

  it('交通（徒歩・バス便）を読む', () => {
    expect(parseRehouseAccess('東急目黒線 不動前駅 徒歩6分')).toEqual({ line: '東急目黒線', station: '不動前', walk: 6 });
    expect(parseRehouseAccess('JR山手線 目黒駅 バス8分 架空町 徒歩3分')).toEqual({ line: 'JR山手線', station: '目黒', walk: 11, bus: true });
    expect(parseRehouseAccess('')).toBeNull();
  });

  it('区の一覧から、建物と部屋を合わせて部屋を取り出す', () => {
    const html = listPage(
      [
        building([
          room(),
          room({ propertyCode: '4X100002', rent: 21, managementFee: '-', initialCost: '2ヶ月/1ヶ月/-', otherPropertyInfo: '1階 / 1SLDK / 48.3㎡ / 北向き', propertyImage: { url: '//img.example/x.jpg', altTitle: 'エントランス' } }),
          room({ propertyCode: '4X100003', isDeleted: true }),
          room({ propertyCode: '4X100004', initialCost: '-/-/3ヶ月' }),
        ]),
        building([room({ propertyCode: '4X200001' })], { tags: [{ content: '賃貸アパート' }], buildingInfos: ['目黒区架空町１２３４−５', 'JR山手線 目黒駅 徒歩9分', '2026年10月 築'] }),
      ],
      { total: 45, lastPage: 2 },
    );
    const result = parseRehouseList(html, NOW);
    expect(result).toMatchObject({ total: 45, lastPage: 2 });
    expect(result.rooms.map((r) => r.id)).toEqual(['r4X100001', 'r4X100002', 'r4X100004', 'r4X200001']);
    expect(result.rooms[0]).toEqual({
      id: 'r4X100001',
      url: 'https://www.rehouse.co.jp/rent/bkdetail/4X100001/',
      name: '架空パークハウス',
      address: '東京都目黒区架空町2',
      access: [{ line: '東急目黒線', station: '不動前', walk: 6 }],
      age: 10,
      floor: 5,
      rent: 185000,
      fee: 10000,
      deposit: 185000,
      keyMoney: 0,
      layout: '2LDK',
      layoutLabel: '2LDK',
      area: 55.2,
      type: 'mansion',
      direction: '南東',
      plan: 'https://img.example/plan-1.jpg',
      image: 'https://img.example/building-1.jpg',
    });
    // 間取り図でない画像は、間取り図として使わない
    expect(result.rooms[1]).toMatchObject({ rent: 210000, fee: 0, deposit: 420000, keyMoney: 210000, layout: '1LDK', layoutLabel: '1SLDK', direction: '北', plan: null });
    // 保証金しか無い部屋は、保証金を敷金として扱う
    expect(result.rooms[2].deposit).toBe(555000);
    // 丁目の無い町の番地は外す
    expect(result.rooms[3]).toMatchObject({ type: 'apartment', age: 0, address: '東京都目黒区架空町' });
  });

  it('詳細ページから、交通（近い順）・階建て・構造・向き・二人入居の可否・設備を読む', () => {
    const detail = parseRehouseDetail(detailPage());
    expect(detail).toMatchObject({
      access: [
        { line: 'JR山手線', station: '五反田', walk: 4 },
        { line: '東急目黒線', station: '不動前', walk: 6 },
        { line: 'JR山手線', station: '目黒', walk: 11, bus: true },
      ],
      floors: 7,
      structure: '鉄筋コンクリート造',
      direction: '南東',
      twoOk: true,
      moveIn: '即時',
    });
    expect([...detail.features].sort()).toEqual(['bt', 'monitor', 'now', 'reheat', 'south', 'wic'].sort());
    // 画面の表に向きが無ければ、データの向き（記号）から読む
    expect(parseRehouseDetail(detailPage({ rows: {}, data: { balconyDirection: 'NW' } })).direction).toBe('北西');
    expect(parseRehouseDetail(detailPage({ equipment: ['単身者限定'] })).twoOk).toBe(false);
    expect(parseRehouseDetail(detailPage({ data: { deletedFlag: true } }))).toBeNull();
    expect(parseRehouseDetail(page({ other: {} }))).toBeNull();
  });
});

describe('三井のリハウスの物件の組み立て', () => {
  const listed = { ...parseRehouseList(listPage([building([room({ otherPropertyInfo: '7階 / 2LDK / 55.2㎡ / 北向き' })])]), NOW).rooms[0], ward: '目黒区' };
  const detail = parseRehouseDetail(detailPage());

  it('一覧と詳細から、アプリが読む形の物件にする（向きは詳細を優先）', () => {
    const p = toRehouseProperty(listed, detail, { features: ['bt'] }, '2026-12-01');
    expect(p).toMatchObject({ id: 'r4X100001', source: 'rehouse', ward: '目黒区', floor: 7, floors: 7, direction: '南東', twoOk: true, structure: '鉄筋コンクリート造', firstSeen: '2026-12-01' });
    expect(p.access[0].station).toBe('五反田');
    expect(p.features).toEqual(expect.arrayContaining(['bt', 'south', 'f2', 'top', 'nokey', 'now']));
  });

  it('種類や必須の設備が取得条件に合わなければ載せない', () => {
    expect(toRehouseProperty(listed, detail, { types: ['apartment'] }, null)).toBeNull();
    expect(toRehouseProperty(listed, detail, { features: ['al'] }, null)).toBeNull();
  });

  it('公開用の形にしてアプリで読み戻しても、掲載元・URL・画像が残る', () => {
    const p = toRehouseProperty(listed, detail, {}, null);
    const back = fromRaw(compactDataset({ source: 'suumo', updatedAt: '2026-12-08T00:00:00.000Z', conditions: {}, areas: [], properties: [p] })).properties[0];
    expect(back).toMatchObject({ id: 'r4X100001', source: 'rehouse', url: p.url, plan: p.plan, image: p.image });
  });
});

describe('三井のリハウスの取得', () => {
  const config = { rentMax: 20, layouts: ['2LDK'], areaMin: 30 };
  beforeEach(() => {
    state.files.clear();
    state.pages.clear();
    state.seen.length = 0;
    state.log = [];
    state.pages.set('/rent/area/prefecture/13/city/', citiesPage([['13110', '目黒区', 3], ['13112', '世田谷区', 0], ['13113', '渋谷区', 5]]));
    // 1: 新しい部屋 / 2: ほかのサイトにある部屋（3 階） / 3: 賃料が条件の外（2 ページ目）
    state.pages.set(rehouseListPath('13110', 1), listPage([building([room(), room({ propertyCode: '4X100002', otherPropertyInfo: '3階 / 2LDK / 55.2㎡ / 南向き' })])], { lastPage: 2 }));
    state.pages.set(rehouseListPath('13110', 2), listPage([building([room({ propertyCode: '4X100003', rent: 30 })])], { lastPage: 2 }));
    state.pages.set('/rent/bkdetail/4X100001/', detailPage());
  });

  it('取得するエリアの区だけを読み、ほかのサイトに無い部屋を取り込む', async () => {
    const out = await fetchRehouse({ config, areas: [{ name: '目黒区' }, { name: '世田谷区' }], firstSeenOf: () => null, isListed: (r) => r.floor === 3, log: (l) => state.log.push(l) });
    expect(out.map((p) => p.id)).toEqual(['r4X100001']);
    // 物件の無い区（世田谷区）と、取得するエリアの外の区（渋谷区）は読まない
    expect(state.seen).toEqual(['/rent/area/prefecture/13/city/', rehouseListPath('13110', 1), rehouseListPath('13110', 2), '/rent/bkdetail/4X100001/']);
    expect(state.log.join(' ')).toContain('ほかのサイトにもある 1 部屋');
    expect(Object.keys(JSON.parse(state.files.get('rehouse-details.json')).details)).toEqual(['r4X100001']);
  });
});
