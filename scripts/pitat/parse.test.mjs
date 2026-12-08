import { describe, expect, it } from 'vitest';
import { fromRaw } from '../../src/data/dataset.ts';
import { compactDataset } from '../compact.mjs';
import { buildPitatListPath, toPitatProperty } from './fetch.mjs';
import { building, detailPage, item, linesPage, listPage, stationsPage } from './fixtures.mjs';
import { parsePitatAccess, parsePitatDetail, parsePitatLines, parsePitatList, parsePitatStations } from './parse.mjs';

const NOW = new Date('2026-12-08T00:00:00+09:00');

describe('ピタットハウスのページの解析', () => {
  it('路線と駅の一覧から、検索に使うコードの表を作る（店舗・事務所の路線は読まない）', () => {
    expect(parsePitatLines(linesPage([['321', '東急東横線'], ['327', '東急目黒線 (12)']]))).toEqual([
      { code: '321', name: '東急東横線' },
      { code: '327', name: '東急目黒線' },
    ]);
    expect(parsePitatStations(stationsPage('327', [['100', '不動前'], ['200', '目黒駅']]), '327')).toEqual([
      { code: '327/100', line: '327', station: '100', name: '不動前' },
      { code: '327/200', line: '327', station: '200', name: '目黒' },
    ]);
  });

  it('交通（徒歩・バス便）を読む', () => {
    expect(parsePitatAccess('東急目黒線 「不動前駅」 徒歩6分')).toEqual({ line: '東急目黒線', station: '不動前', walk: 6 });
    expect(parsePitatAccess('JR山手線 「目黒駅」 バス（架空バス）8分 「架空町」 徒歩2分')).toEqual({ line: 'JR山手線', station: '目黒', walk: 10, bus: true });
    expect(parsePitatAccess('JR山手線 「目黒駅」 バス18分 「バス停から」 徒歩6分')).toEqual({ line: 'JR山手線', station: '目黒', walk: 24, bus: true });
    expect(parsePitatAccess('')).toBeNull();
  });

  it('検索結果から、建物の欄と部屋の欄を合わせて部屋を取り出す', () => {
    const html = listPage(
      [
        building([item(), item({ code: 'ST7000002_3', floor: '1-2階', rent: '18', fee: '-', deposit: '-', keyMoney: '18<span class="sm">万円</span>', layout: '1SLDK/48.3㎡' }), item({ code: 'X1', rent: '' })]),
        building([item({ code: '700003_0001', floor: '3階建て', layout: '3LDK/80㎡' })], { kind: '一戸建', info: '2026年11月' }),
      ],
      { buildingsTotal: 75 },
    );
    const result = parsePitatList(html, NOW, { page: 1, perPage: 50 });
    expect(result).toMatchObject({ buildings: 2, total: 75, more: true });
    expect(result.rooms).toHaveLength(3);
    expect(result.rooms[0]).toEqual({
      id: 'p700001_0101',
      url: 'https://www.pitat.com/rentDetail/700001_0101.html',
      name: '架空レジデンス',
      address: '東京都目黒区架空町2',
      access: [
        { line: '東急目黒線', station: '不動前', walk: 6 },
        { line: 'JR山手線', station: '目黒', walk: 10, bus: true },
      ],
      age: 10,
      floor: 1,
      floorsHint: null,
      rent: 152000,
      fee: 8000,
      deposit: 152000,
      keyMoney: 0,
      layout: '2LDK',
      layoutLabel: '2LDK',
      area: 55.2,
      type: 'mansion',
      plan: 'https://img.example/M700001_0101.jpg?id=1',
      image: 'https://img.example/700001_0101_2_1.jpg?id=1',
    });
    expect(result.rooms[1]).toMatchObject({ id: 'pST7000002_3', floor: 1, fee: 0, deposit: 0, keyMoney: 180000, layout: '1LDK', layoutLabel: '1SLDK' });
    expect(result.rooms[2]).toMatchObject({ type: 'house', floor: 1, floorsHint: 3, age: 0 });
    expect(parsePitatList(html, NOW, { page: 2, perPage: 50 }).more).toBe(false);
  });

  it('詳細ページから、階建て・構造・向き・二人入居の可否・設備を読む', () => {
    const detail = parsePitatDetail(detailPage());
    expect(detail).toMatchObject({ floors: 5, structure: '鉄筋コンクリート造', direction: '南東', twoOk: true, moveIn: '2027年1月中旬' });
    expect([...detail.features].sort()).toEqual(['box', 'bike', 'bt', 'citygas', 'gas', 'monitor', 'pet', 'reheat', 'sink', 'south', 'stove2', 'sysk'].sort());
    expect(parsePitatDetail(detailPage({ features: '単身者限定', direction: '-', parking: '有り(空きあり)' }))).toMatchObject({ twoOk: false, direction: null });
    expect(parsePitatDetail(detailPage({ parking: '有り(空きあり)' })).features).toContain('park');
    expect(parsePitatDetail(detailPage({ features: 'ペット相談可' })).twoOk).toBeNull();
    expect(parsePitatDetail('<html><body>お探しの物件は見つかりませんでした</body></html>')).toBeNull();
  });
});

describe('ピタットハウスの検索の条件', () => {
  it('取得条件を、サイトで選べる値に広げて指定する', () => {
    const path = buildPitatListPath({ code: '327/100' }, { rentMin: 8.2, rentMax: 20.3, inclFee: true, layouts: ['2LDK', '1LDK', '4LDK'], areaMin: 32, areaMax: 58, features: ['bt', 'south', 'nodep'] }, 2);
    expect(path.startsWith('/rent/railroad/0/13/327/100?')).toBe(true);
    expect(Object.fromEntries(new URLSearchParams(path.split('?')[1]))).toEqual({
      cnryFm: '80000',
      cnryTo: '250000',
      kkFlg: 'true',
      'floorPlan[3]': '1LDK#1SLDK#1LK#1SLK',
      'floorPlan[6]': '2LDK#2SLDK#2LK#2SLK',
      'floorPlan[10]': '4K#4SK#4R',
      'floorPlan[11]': '4DK#4SDK',
      'floorPlan[12]': '4LDK#4SLDK#4LK#4SLK#5',
      'symnDc.from': '30',
      'symnDc.to': '60',
      'kodawari[50]': 'バス・トイレ別',
      'kodawari[4]': '南向き',
      rowCount: '50',
      page: '2',
    });
  });
});

describe('ピタットハウスの物件の組み立て', () => {
  const room = { ...parsePitatList(listPage([building([item({ floor: '5階' })])]), NOW).rooms[0], ward: '目黒区' };
  const detail = parsePitatDetail(detailPage());

  it('検索結果と詳細から、アプリが読む形の物件にする（交通は近い順。バス便は後ろ）', () => {
    const p = toPitatProperty({ ...room, access: [...room.access, room.access[0]].reverse() }, detail, { features: ['bt'] }, '2026-12-01');
    expect(p).toMatchObject({
      id: 'p700001_0101',
      source: 'pitat',
      room: '',
      ward: '目黒区',
      type: 'mansion',
      structure: '鉄筋コンクリート造',
      floor: 5,
      floors: 5,
      direction: '南東',
      twoOk: true,
      firstSeen: '2026-12-01',
    });
    expect(p.access.map((a) => a.station)).toEqual(['不動前', '目黒']);
    expect(p.features).toEqual(expect.arrayContaining(['bt', 'f2', 'top', 'nokey', 'south']));
  });

  it('種類や必須の設備が取得条件に合わなければ載せない', () => {
    expect(toPitatProperty(room, detail, { types: ['apartment'] }, null)).toBeNull();
    expect(toPitatProperty(room, { ...detail, features: [] }, { features: ['wic'] }, null)).toBeNull();
    expect(toPitatProperty(room, { ...detail, features: [] }, { features: ['corner'] }, null).features).toContain('corner');
  });

  it('公開用の形にしてアプリで読み戻しても、掲載元・URL・画像が残る', () => {
    const p = toPitatProperty(room, detail, {}, null);
    const back = fromRaw(compactDataset({ source: 'suumo', updatedAt: '2026-12-08T00:00:00.000Z', conditions: {}, areas: [], properties: [p] })).properties[0];
    expect(back).toMatchObject({ id: 'p700001_0101', source: 'pitat', url: p.url, plan: p.plan, image: p.image });
  });
});
