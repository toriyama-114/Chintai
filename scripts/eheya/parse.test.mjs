import { describe, expect, it } from 'vitest';
import { fromRaw } from '../../src/data/dataset.ts';
import { compactDataset } from '../compact.mjs';
import { buildEheyaListPath, pickEheyaRooms, toEheyaProperty } from './fetch.mjs';
import { building, detailPage, linePage, listPage, listing, page } from './fixtures.mjs';
import { pageProps, parseEheyaAccessText, parseEheyaDetail, parseEheyaList, parseEheyaStations } from './parse.mjs';

describe('いい部屋ネットのページの解析', () => {
  it('埋め込まれたデータが無いページは、エラーにする', () => {
    expect(() => pageProps('<html><body>メンテナンス中</body></html>')).toThrow('埋め込まれたデータがありません');
    expect(pageProps(page({ a: 1 }))).toEqual({ a: 1 });
  });

  it('路線の一覧から、駅コードの表を作る（同じ駅コードは 1 件）', () => {
    expect(parseEheyaStations(linePage())).toEqual([
      { code: '100', name: '中目黒', lineName: '東横線' },
      { code: '300', name: '祐天寺', lineName: '東横線' },
      { code: '200', name: '中目黒', lineName: '日比谷線' },
    ]);
  });

  it('検索結果の交通（徒歩・バス便）を読む', () => {
    expect(parseEheyaAccessText('東横線 中目黒駅 徒歩8分')).toEqual({ line: '東横線', station: '中目黒', walk: 8 });
    expect(parseEheyaAccessText('山手線 渋谷駅 バス10分 架空町停 徒歩3分')).toEqual({ line: '山手線', station: '渋谷', walk: 13, bus: true });
    expect(parseEheyaAccessText('')).toBeNull();
  });

  it('検索結果から、部屋を取り出す', () => {
    const html = listPage(
      [
        building([
          listing(),
          listing({
            propertyFullId: '300000000000002000001',
            housePlan: '1SLDK',
            floor: '1階',
            roomNumber: null,
            securityDeposit: { unit: 'YEN', number: 0 },
            keyMoney: { unit: 'MONTH', number: 1.5 },
            buildingKind: 'APARTMENT',
            isMoveInStatusAvailable: false,
          }),
          // 賃料の分からない掲載は読み飛ばす
          listing({ propertyFullId: '300000000000003000001', price: null }),
        ]),
        building([listing({ propertyFullId: '300000000000004000001' })], { age: '築1年未満', mainTransportationText: '山手線 渋谷駅 バス10分 架空町停 徒歩3分' }),
      ],
      { totalCount: 45 },
    );
    const result = parseEheyaList(html);
    expect(result).toMatchObject({ buildings: 2, total: 45, more: true });
    expect(result.rooms).toHaveLength(3);
    expect(result.rooms[0]).toEqual({
      id: 'e300000000000001000001',
      url: 'https://www.eheya.net/detail/300000000000001000001/',
      name: '架空レジデンス',
      room: '301',
      address: '東京都目黒区架空町2',
      access: [{ line: '東横線', station: '中目黒', walk: 8 }],
      age: 12,
      floors: 5,
      floor: 3,
      rent: 150000,
      fee: 8000,
      deposit: 150000,
      keyMoney: 75000,
      layout: '2LDK',
      layoutLabel: '2LDK',
      area: 52.3,
      type: 'mansion',
      isNow: true,
      plan: 'https://img.example/plan-1.jpg',
      image: 'https://img.example/room-1.jpg',
    });
    expect(result.rooms[1]).toMatchObject({ room: '', layout: '1LDK', layoutLabel: '1SLDK', floor: 1, deposit: 0, keyMoney: 225000, type: 'apartment', isNow: false });
    expect(result.rooms[2]).toMatchObject({ age: 0, access: [{ line: '山手線', station: '渋谷', walk: 13, bus: true }] });
  });

  it('最後のページでは、次のページが無いと分かる', () => {
    expect(parseEheyaList(listPage([building([listing()])], { offset: 40, totalCount: 41 })).more).toBe(false);
    expect(parseEheyaList(listPage([], { totalCount: 0 }))).toEqual({ rooms: [], buildings: 0, total: 0, more: false });
    expect(() => parseEheyaList(page({ type: 'error' }))).toThrow('検索結果を読み取れませんでした');
  });

  it('詳細ページから、交通・設備・二人入居の可否・構造・向きを読む', () => {
    const detail = parseEheyaDetail(detailPage());
    expect(detail).toMatchObject({
      // 徒歩の近い順。バス便は後ろ
      access: [
        { line: '東横線', station: '中目黒', walk: 8 },
        { line: '東横線', station: '祐天寺', walk: 12 },
        { line: '山手線', station: '渋谷', walk: 13, bus: true },
      ],
      room: '301',
      floors: 5,
      structure: '鉄筋コンクリート',
      direction: '南東',
      twoOk: true,
      moveIn: '2027年1月中旬',
    });
    expect([...detail.features].sort()).toEqual(['al', 'box', 'bt', 'gas', 'monitor', 'reheat', 'south', 'stove2'].sort());
  });

  it('詳細ページの二人入居の可否と構造を、書き方ごとに読み分ける', () => {
    const features = (...labels) => labels.map((label) => ({ kind: 'A', label, value: true }));
    expect(parseEheyaDetail(detailPage({ propertyFeatures: features('二人入居不可') })).twoOk).toBe(false);
    expect(parseEheyaDetail(detailPage({ propertyFeatures: features('エアコン') })).twoOk).toBeNull();
    expect(parseEheyaDetail(detailPage({ buildingStructure: 'GAUGE_STEEL_REINFORCED_CONCRETE' })).structure).toBe('鉄骨鉄筋コンクリート');
    expect(parseEheyaDetail(detailPage({ buildingStructure: 'LIGHT_GAUGE_STEEL' })).structure).toBe('軽量鉄骨');
    expect(parseEheyaDetail(detailPage({ buildingStructure: 'WOODEN', windowDirection: null }))).toMatchObject({ structure: '木造', direction: null });
    // 募集が終わっていて、物件のデータが無いページ
    expect(parseEheyaDetail(page({ type: 'error' }))).toBeNull();
  });
});

describe('いい部屋ネットの検索の条件', () => {
  it('取得条件を、サイトで選べる値に広げて指定する', () => {
    const path = buildEheyaListPath('100', { rentMin: 8.2, rentMax: 20.3, layouts: ['1LDK', '2DK', 'ワンルーム', '4LDK'], areaMin: 32, areaMax: 58, features: ['bt', 'al', 'south'] });
    expect(path.startsWith('/tokyo/station/100/search/?')).toBe(true);
    const q = new URLSearchParams(path.split('?')[1]);
    expect(q.get('price_from')).toBe('80000');
    expect(q.get('price_to')).toBe('210000');
    expect(q.getAll('house_plan')).toEqual(['1LDK', '2DK', '1R', '4K_more']);
    expect(q.get('use_part_area_from')).toBe('30');
    expect(q.get('use_part_area_to')).toBe('60');
    expect(q.get('toilet_code')).toBe('1');
    expect(q.get('autolock_code')).toBe('1');
    expect(q.has('price_and_cost')).toBe(false);
    expect(q.has('page')).toBe(false);
  });

  it('2 ページ目以降・管理費込み・建物の種類', () => {
    const q = new URLSearchParams(buildEheyaListPath('100', { rentMax: 25, inclFee: true, types: ['apartment'] }, 3).split('?')[1]);
    expect(Object.fromEntries(q)).toEqual({ page: '3', price_to: '250000', price_and_cost: '1', kind_code: '3' });
    // 種類を 2 つ以上選んでいるときは、サイトでは絞らない（取得後に絞る）
    expect(buildEheyaListPath('100', { types: ['mansion', 'apartment'] })).toBe('/tokyo/station/100/search/');
  });
});

describe('いい部屋ネットの部屋の選び方', () => {
  const room = (id, over = {}) => ({ id, room: '', address: '東京都目黒区架空町2', floor: 3, rent: 150000, layout: '2LDK', area: 52.3, ...over });

  it('同じ部屋の別の掲載は 1 件にまとめ、部屋番号の分かる掲載を残す', () => {
    const { picked, duplicates, listed } = pickEheyaRooms([room('e1'), room('e2', { room: '301' }), room('e3'), room('e4', { floor: 4 })]);
    expect(picked.map((r) => r.id)).toEqual(['e2', 'e4']);
    expect({ duplicates, listed }).toEqual({ duplicates: 2, listed: 0 });
  });

  it('前回までに取り込んだ掲載を優先する（ID が変わらないように）', () => {
    const { picked } = pickEheyaRooms([room('e1'), room('e2', { room: '301' }), room('e3')], { known: new Set(['e3']) });
    expect(picked.map((r) => r.id)).toEqual(['e3']);
  });

  it('ほかのサイトですでに集めた部屋は外す。前回までに取り込んだ部屋は残す', () => {
    const isListed = (r) => r.floor === 3 || r.floor === 4;
    const { picked, listed } = pickEheyaRooms([room('e1'), room('e2', { floor: 4 }), room('e3', { floor: 5 })], { known: new Set(['e2']), isListed });
    expect(picked.map((r) => r.id)).toEqual(['e2', 'e3']);
    expect(listed).toBe(1);
  });
});

describe('いい部屋ネットの物件の組み立て', () => {
  const room = { ...parseEheyaList(listPage([building([listing()])])).rooms[0], ward: '目黒区' };
  const detail = parseEheyaDetail(detailPage());

  it('検索結果と詳細から、アプリが読む形の物件にする', () => {
    const p = toEheyaProperty(room, detail, { features: ['bt'] }, '2026-12-01');
    expect(p).toMatchObject({
      id: 'e300000000000001000001',
      source: 'eheya',
      url: 'https://www.eheya.net/detail/300000000000001000001/',
      name: '架空レジデンス',
      room: '301',
      ward: '目黒区',
      address: '東京都目黒区架空町2',
      rent: 150000,
      fee: 8000,
      deposit: 150000,
      keyMoney: 75000,
      layout: '2LDK',
      area: 52.3,
      age: 12,
      type: 'mansion',
      structure: '鉄筋コンクリート',
      floor: 3,
      floors: 5,
      direction: '南東',
      twoOk: true,
      firstSeen: '2026-12-01',
      moveIn: '2027年1月中旬',
      plan: 'https://img.example/plan-1.jpg',
      image: 'https://img.example/room-1.jpg',
    });
    expect(p.access).toHaveLength(3);
    // 即入居可・2 階以上は、検索結果から付ける
    expect(p.features).toEqual(expect.arrayContaining(['bt', 'now', 'f2', 'al', 'south']));
    expect(p.features).not.toContain('top');
  });

  it('サイトの検索で絞り込んだ設備は、設備欄に無くても「ある」として扱う', () => {
    const bare = { ...detail, features: [] };
    expect(toEheyaProperty(room, bare, { features: ['bt'] }, null).features).toContain('bt');
    // サイトで絞り込めない設備は、設備欄に無ければ条件に合わない
    expect(toEheyaProperty(room, bare, { features: ['south'] }, null)).toBeNull();
  });

  it('種類が取得条件に合わなければ載せない。敷金・礼金なしと最上階を付ける', () => {
    expect(toEheyaProperty(room, detail, { types: ['apartment'] }, null)).toBeNull();
    const top = toEheyaProperty({ ...room, floor: 5, deposit: 0, keyMoney: 0 }, detail, {}, null);
    expect(top.features).toEqual(expect.arrayContaining(['top', 'nodep', 'nokey']));
  });

  it('公開用の形にしてアプリで読み戻しても、掲載元・URL・画像が残る', () => {
    const p = toEheyaProperty(room, detail, {}, null);
    const compact = compactDataset({ source: 'suumo', updatedAt: '2026-12-08T00:00:00.000Z', conditions: {}, areas: [], properties: [p] });
    const back = fromRaw(compact).properties[0];
    expect(back).toMatchObject({ id: p.id, source: 'eheya', url: p.url, room: '301', plan: p.plan, image: p.image, twoOk: true });
  });
});
