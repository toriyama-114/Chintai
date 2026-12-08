import { describe, expect, it } from 'vitest';
import { fromRaw } from '../../src/data/dataset.ts';
import { compactDataset } from '../compact.mjs';
import { buildHebelListPath, toHebelProperty } from './fetch.mjs';
import { building, detailPage, listPage, row } from './fixtures.mjs';
import { hebelMoney, parseHebelAccess, parseHebelDetail, parseHebelList } from './parse.mjs';

const NOW = new Date('2026-12-08T00:00:00+09:00');

describe('ヘーベルメゾンのページの解析', () => {
  it('交通と、月数・金額で書かれた敷金・礼金を読む', () => {
    expect(parseHebelAccess('ＪＲ山手線 目黒駅 歩8分')).toEqual({ line: 'JR山手線', station: '目黒', walk: 8 });
    expect(parseHebelAccess('東急目黒線 不動前駅 バス5分 架空町停 歩2分')).toEqual({ line: '東急目黒線', station: '不動前', walk: 7, bus: true });
    expect(parseHebelAccess('')).toBeNull();
    expect(hebelMoney('1ヶ月', 150000)).toBe(150000);
    expect(hebelMoney('0.5ヶ月', 151000)).toBe(75500);
    expect(hebelMoney('10万円', 150000)).toBe(100000);
    expect(hebelMoney('0.9万円', 150000)).toBe(9000);
    expect(hebelMoney('なし', 150000)).toBe(0);
    expect(hebelMoney('-', 150000)).toBe(0);
  });

  it('検索結果から、建物の欄と部屋の表を合わせて部屋を取り出す', () => {
    const html = listPage(
      [
        building([
          row(),
          row({ code: 'B70000001202', room: '202号室', rent: '16.8', fee: '1万円', deposit: '0.5ヶ月', keyMoney: '1ヶ月', floor: '2階', layout: '1SLDK', area: '48.30m²', day: '即入居可能', features: ['2階以上'] }),
          // 賃料の読めない行は読み飛ばす
          row({ code: 'B70000001303', rent: '' }),
        ]),
        building([row({ code: 'B70000002101' })], { name: '架空メゾン', builtLabel: '［新築］', built: '2026年11月', access: '東急目黒線 不動前駅 歩6分' }),
      ],
      { next: true },
    );
    const result = parseHebelList(html, NOW);
    expect(result).toMatchObject({ buildings: 2, more: true });
    expect(result.rooms).toHaveLength(3);
    expect(result.rooms[0]).toEqual({
      id: 'b70000001101',
      url: 'https://www.afr-web.co.jp/hebel-rooms/search/detail/?clientcorp_room_cd=B70000001101',
      name: '架空ヘーベルメゾンA',
      room: '101',
      address: '東京都目黒区架空町2',
      access: [
        { line: 'JR山手線', station: '目黒', walk: 8 },
        { line: '東急目黒線', station: '不動前', walk: 6 },
      ],
      age: 8,
      floor: 1,
      rent: 152000,
      fee: 9000,
      deposit: 152000,
      keyMoney: 0,
      layout: '2LDK',
      layoutLabel: '2LDK',
      area: 55.2,
      isNow: false,
      moveIn: '2027年1月中旬',
      features: ['bt', 'al', 'net', 'pet'],
      plan: 'https://img.example/plan-101.jpg',
      image: 'https://img.example/building.jpg',
    });
    expect(result.rooms[1]).toMatchObject({ id: 'b70000001202', room: '202', floor: 2, fee: 10000, deposit: 84000, keyMoney: 168000, layout: '1LDK', layoutLabel: '1SLDK', isNow: true, moveIn: null });
    expect(result.rooms[2]).toMatchObject({ id: 'b70000002101', name: '架空メゾン', age: 0, access: [{ station: '不動前' }] });
    expect(parseHebelList(listPage([])).more).toBe(false);
  });

  it('詳細ページから、種類・階建て・構造・向き・二人入居の可否・設備を読む（検索条件の欄は読まない）', () => {
    const detail = parseHebelDetail(detailPage());
    expect(detail).toMatchObject({ type: 'mansion', floors: 3, structure: '鉄骨', direction: '南西', twoOk: true, moveIn: '2027年1月中旬' });
    expect([...detail.features].sort()).toEqual(['box', 'bt', 'monitor', 'park', 'reheat', 'sink', 'south'].sort());
    expect(parseHebelDetail(detailPage({ kind: 'アパート', conditions: '二人入居不可', parking: '無', direction: '-' }))).toMatchObject({ type: 'apartment', twoOk: false, direction: null });
    expect(parseHebelDetail(detailPage({ conditions: '子供可' })).twoOk).toBeNull();
    expect(parseHebelDetail('<html><body>お探しの物件は見つかりませんでした</body></html>')).toBeNull();
  });
});

describe('ヘーベルメゾンの検索の条件', () => {
  it('取得条件を、サイトで選べる値に広げて指定する', () => {
    const path = buildHebelListPath({ rentMin: 8.2, rentMax: 20.3, layouts: ['1LDK', '2DK', '3LDK'], areaMin: 32, areaMax: 58, features: ['bt', 'al', 'south'] }, 3);
    expect(path.startsWith('/hebel-rooms/search/list_a/?')).toBe(true);
    const q = new URLSearchParams(path.split('?')[1]);
    expect(Object.fromEntries(q)).toEqual({
      pref_cd: '13',
      rent_amount_lower: '80000',
      rent_amount_upper: '300000',
      room_layout_type: '1LDK,1SLDK,2DK,2SDK,3K,3SK,3DK,3SDK,3LDK,3SLDK,4K,4SK,4DK,4SDK,4LDK,4SLDK',
      square_lower: '30',
      square_upper: '60',
      equipment_and: 'BT_separate,autolock',
      orderfield: '4',
      order: '1',
      start: '3',
    });
    expect(Object.fromEntries(new URLSearchParams(buildHebelListPath({ inclFee: true }).split('?')[1]))).toEqual({ pref_cd: '13', rent_total_upper: '1', orderfield: '4', order: '1' });
  });
});

describe('ヘーベルメゾンの物件の組み立て', () => {
  const room = { ...parseHebelList(listPage([building([row({ floor: '3階' })])]), NOW).rooms[0], ward: '目黒区' };
  const detail = parseHebelDetail(detailPage());

  it('検索結果と詳細から、アプリが読む形の物件にする', () => {
    const p = toHebelProperty(room, detail, { features: ['bt'] }, '2026-12-01');
    expect(p).toMatchObject({
      id: 'b70000001101',
      source: 'hebel',
      name: '架空ヘーベルメゾンA',
      room: '101',
      ward: '目黒区',
      type: 'mansion',
      structure: '鉄骨',
      floor: 3,
      floors: 3,
      direction: '南西',
      twoOk: true,
      firstSeen: '2026-12-01',
      moveIn: '2027年1月中旬',
      plan: 'https://img.example/plan-101.jpg',
    });
    // 一覧の設備（オートロック・ペット）と詳細の設備をあわせ、階・敷礼から分かる条件も付ける
    expect(p.features).toEqual(expect.arrayContaining(['bt', 'al', 'pet', 'reheat', 'south', 'f2', 'top', 'nokey']));
    expect(p.features).not.toContain('nodep');
  });

  it('種類や必須の設備が取得条件に合わなければ載せない', () => {
    expect(toHebelProperty(room, detail, { types: ['apartment'] }, null)).toBeNull();
    // サイトで絞り込めない設備（南向き以外）は、設備欄に無ければ条件に合わない
    expect(toHebelProperty(room, { ...detail, features: [] }, { features: ['corner'] }, null)).toBeNull();
    // サイトで絞り込んだ設備は、設備欄に無くても「ある」として扱う
    expect(toHebelProperty({ ...room, features: [] }, { ...detail, features: [] }, { features: ['wic'] }, null).features).toContain('wic');
  });

  it('公開用の形にしてアプリで読み戻しても、掲載元・URL・画像が残る', () => {
    const p = toHebelProperty(room, detail, {}, null);
    const back = fromRaw(compactDataset({ source: 'suumo', updatedAt: '2026-12-08T00:00:00.000Z', conditions: {}, areas: [], properties: [p] })).properties[0];
    expect(back).toMatchObject({ id: p.id, source: 'hebel', url: p.url, room: '101', plan: p.plan, image: p.image, structure: '鉄骨' });
  });
});
