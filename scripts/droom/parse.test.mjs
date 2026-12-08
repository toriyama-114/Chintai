import { describe, expect, it } from 'vitest';
import { fromRaw } from '../../src/data/dataset.ts';
import { compactDataset } from '../compact.mjs';
import { buildDroomListPath, matchesConfig } from './fetch.mjs';
import { ageFromBuilt, normalizeAddress, parseDroomAccess, parseDroomDetail, parseDroomList } from './parse.mjs';

// 実際のページと同じ構造を持つ、架空の物件だけで作ったテスト用 HTML
const row = ({ id, no, rent, layout, moveIn }) => `
<tr class="room-list__tr room-list__tr--border">
<td class="room-list__td"><label class="room-list__checkbox"><input class="js-checkbox" name="room_id[]" type="checkbox" value="${id}"></label></td>
<td class="room-list__td"><div class="room-list__modal"><div class="room-list__target">
<figure class="room-list__img list__img--modal"><img src="https://img.example/layout/${id}.jpg"></figure></div></div></td>
<td class="room-list__td">${no}号室</td>
<td class="room-list__td"><span>${rent}</span>万円</td>
<td class="room-list__td">${layout}</td>
<td class="room-list__td">${moveIn}</td>
<td class="room-list__td"><div class="room-list__parking"><span>なし</span></div></td>
<td class="room-list__td"><div class="room-list__btn room-list__btn--rarrow">
<a href="https://www.droom-daiwaliving.net/700000001-001-${no}/" target="_blank">詳細を見る</a></div></td>
</tr>`;

const bottom = (fee) => `<div class="room-list__bottom"><div class="room-list__row"><dl class="room-list__dl"><dt>管理費</dt>
<dd>${fee}</dd></dl></div></div>`;

const card = (name, rooms) => `
<div class="result__card">
<h3 class="result__subtitle result__subtitle--sp">${name}</h3>
<div class="result__top"><div class="result__left"><figure class="result__img"><img src="https://img.example/building.jpg">
</figure></div>
<div class="result__right"><h3 class="result__subtitle">${name}</h3>
<ul class="result__list result__list--left"><li class="result__item">
<p class="result__label">所在地</p>
<p class="result__text"> 東京都 江戸川区架空町２丁目 3-12 </p></li></ul>
<ul class="result__list result__list--rihgt"><li class="result__item">
<p class="result__label">築年月</p>
<p class="result__text"> 2024年 07月 </p></li></ul>
<ul class="result__list result__list--left"><li class="result__item">
<p class="result__label result__label--trans">交 通</p>
<div class="result__station">
<p class="result__minute">都営新宿線「篠崎」バス9分「架空橋」停徒歩3分</p>
<p class="result__minute">東西線「葛西」徒歩10分</p>
</div></li></ul>
<ul class="result__list result__list--rihgt"><li class="result__item">
<p class="result__label">階 数</p>
<p class="result__text">地上3階</p></li></ul>
</div></div>
<div class="room-list"><table class="room-list__table">
<tr class="room-list__tr"><th class="room-list__th">号室</th></tr>
${rooms.map(row).join('')}
</table>
${rooms.map((r) => bottom(r.fee)).join('')}
</div></div>`;

const LIST = `<html><body><p>該当物件 <span>169</span> 室 （<span>55</span>棟）</p>
${card('架空レジデンス', [
  { id: '7000001', no: '108', rent: '17.20', layout: '2LDK(50.67m²)', moveIn: '2026年12月下旬', fee: '7,500円' },
  { id: '7000002', no: 'F201', rent: '9.80', layout: '1K(23.55m²)', moveIn: '即入居可', fee: '4,000円' },
])}
</body></html>`;

const NOW = new Date('2026-11-30T00:00:00+09:00');

describe('D-ROOM の一覧ページの解析', () => {
  const { rooms, buildings, totalRooms, totalBuildings } = parseDroomList(LIST, NOW);

  it('建物数と該当件数を読む', () => {
    expect(buildings).toBe(1);
    expect([totalRooms, totalBuildings]).toEqual([169, 55]);
  });

  it('部屋の項目を読み取る（管理費は部屋ごとに対応づける）', () => {
    expect(rooms).toHaveLength(2);
    expect(rooms[0]).toMatchObject({
      id: 'd7000001',
      url: 'https://www.droom-daiwaliving.net/700000001-001-108/',
      name: '架空レジデンス',
      room: '108',
      address: '東京都江戸川区架空町2',
      age: 2,
      floors: 3,
      rent: 172000,
      fee: 7500,
      layout: '2LDK',
      layoutLabel: '2LDK',
      area: 50.67,
      moveIn: '2026年12月下旬',
      plan: 'https://img.example/layout/7000001.jpg',
      image: 'https://img.example/building.jpg',
    });
    expect(rooms[1]).toMatchObject({ id: 'd7000002', room: 'F201', rent: 98000, fee: 4000, layout: '1K', area: 23.55 });
  });

  it('最寄り駅は徒歩で近い順、バス便は最後', () => {
    expect(rooms[0].access).toEqual([
      { line: '東西線', station: '葛西', walk: 10 },
      { line: '都営新宿線', station: '篠崎', walk: 12, bus: true },
    ]);
  });
});

describe('D-ROOM の項目ごとの解析', () => {
  it('交通', () => {
    expect(parseDroomAccess('総武中央線「小岩」徒歩23分')).toEqual({ line: '総武中央線', station: '小岩', walk: 23 });
    expect(parseDroomAccess('東西線「葛西」駅 徒歩10分')).toEqual({ line: '東西線', station: '葛西', walk: 10 });
    expect(parseDroomAccess('車で10分')).toBeNull();
  });

  it('築年月から築年数を出す', () => {
    expect(ageFromBuilt('2024年 07月', NOW)).toBe(2);
    expect(ageFromBuilt('2026年 03月', NOW)).toBe(0);
    expect(ageFromBuilt('2013年 12月', NOW)).toBe(12);
    expect(ageFromBuilt('不明', NOW)).toBeNull();
  });

  it('所在地を SUUMO と同じ形（町名＋丁目まで）にそろえる', () => {
    expect(normalizeAddress(' 東京都 江戸川区東葛西２丁目 3-12 ')).toBe('東京都江戸川区東葛西2');
    expect(normalizeAddress('東京都足立区架空1-2-3')).toBe('東京都足立区架空1');
    expect(normalizeAddress('東京都江戸川区東葛西')).toBe('東京都江戸川区東葛西');
    // 丁目の無い町の番地は外す（SUUMO は町名だけで載せる）。全角のマイナス記号でつないだ番地も
    expect(normalizeAddress('東京都江戸川区架空町１２２６−１')).toBe('東京都江戸川区架空町');
    expect(normalizeAddress('東京都北区架空町715')).toBe('東京都北区架空町');
    expect(normalizeAddress('東京都足立区架空２−３−１２０')).toBe('東京都足立区架空2');
  });
});

describe('D-ROOM の詳細ページの解析', () => {
  const detail = (over = {}) => {
    const v = { 敷金: 'なし', 保証金: 'なし', 礼金: '2ヶ月', 階: '1階部分（地上3階）', 向き: '南東', 形式: '[住居用] アパート', 駐車場: 'なし', ...over };
    return parseDroomDetail(
      `<div class="property__row"><div class="property__head">敷金</div> <div class="property__data">${v.敷金}</div></div>
       <div class="property__row"><div class="property__head">保証金</div> <div class="property__data">${v.保証金}</div></div>
       <div class="property__row"><div class="property__head">礼金</div> <div class="property__data">${v.礼金}</div></div>
       <div class="infomation__row"><div class="infomation__head">建物階数</div> <div class="infomation__data">${v.階}</div></div>
       <div class="infomation__row"><div class="infomation__head">向き</div> <div class="infomation__data">${v.向き}</div></div>
       <div class="infomation__row"><div class="infomation__head">構造</div> <div class="infomation__data">軽量鉄骨造</div></div>
       <div class="infomation__row"><div class="infomation__head">形式</div> <div class="infomation__data">${v.形式}</div></div>
       <div class="infomation__row"><div class="infomation__head">駐車場</div> <div class="infomation__data">${v.駐車場}</div></div>
       <div class="infomation__row"><div class="infomation__head">入居可能日</div> <div class="infomation__data">2026年12月下旬</div></div>
       <div class="infomation__row"><div class="infomation__head">設備</div> <div class="infomation__data">ペット相談&emsp;ガスコンロ&emsp;シャワートイレ&emsp;洗髪洗面化粧台&emsp;バス・トイレ別&emsp;洗濯機置場（室内）&emsp;エアコン（冷暖房）&emsp;オートロック&emsp;宅配BOX&emsp;インターホン（カメラ付き）&emsp;自転車置場&emsp;ガス（都市ガス）</div></div>`,
      172000,
    );
  };

  it('敷金・礼金を金額に直す', () => {
    expect(detail()).toMatchObject({ deposit: 0, keyMoney: 344000 });
    expect(detail({ 敷金: '1ヶ月', 礼金: 'なし' })).toMatchObject({ deposit: 172000, keyMoney: 0 });
    expect(detail({ 敷金: '1.5ヶ月' }).deposit).toBe(258000);
    expect(detail({ 敷金: '100,000円' }).deposit).toBe(100000);
    // 保証金も、入居時に預けるお金として敷金に含める
    expect(detail({ 保証金: '1ヶ月' }).deposit).toBe(172000);
  });

  it('階・向き・建物の種類・構造を読む', () => {
    expect(detail()).toMatchObject({ floor: 1, direction: '南東', type: 'apartment', structure: '軽量鉄骨造', moveIn: '2026年12月下旬' });
    expect(detail({ 階: '10階部分（地上12階）', 形式: '[住居用] マンション' })).toMatchObject({ floor: 10, type: 'mansion' });
  });

  it('設備をこだわり条件に対応づける', () => {
    expect(detail().features.sort()).toEqual(
      ['ac', 'al', 'bike', 'box', 'bt', 'citygas', 'gas', 'monitor', 'pet', 'sink', 'south', 'wash', 'washlet'].sort(),
    );
    expect(detail({ 駐車場: '敷地内 11,000円' }).features).toContain('park');
    expect(detail({ 向き: '北' }).features).not.toContain('south');
  });
});

describe('D-ROOM の取得条件', () => {
  const config = { rentMax: 25, layouts: ['1LDK', '2K', '2DK', '2LDK'], areaMin: 30, walkMax: null, features: ['bt'] };
  const area = { name: '江戸川区', ta: '13', sc: '13123' };
  const room = { rent: 172000, fee: 7500, area: 50.67, age: 2, layout: '2LDK', access: [{ line: '東西線', station: '葛西', walk: 10 }] };

  it('サイト側で指定できる条件を、広めに付ける', () => {
    const q = new URLSearchParams(buildDroomListPath(area, config, 0).split('?')[1]);
    expect(buildDroomListPath(area, config, 0).startsWith('/tokyo/list/?')).toBe(true);
    expect(q.getAll('city[]')).toEqual(['13123']);
    expect(q.get('amount')).toBe('100');
    // 25 万円という選択肢は無いので、次に大きい 30 万円を指定して、あとで正確に絞る
    expect(q.get('rcu')).toBe('300000');
    expect(q.get('sqml')).toBe('30');
    expect(q.getAll('rl[]')).toEqual(['6', '7', '8', '9']);
    expect(q.has('walk')).toBe(false);
    expect(q.has('page_num')).toBe(false);
    expect(new URLSearchParams(buildDroomListPath(area, config, 2).split('?')[1]).get('page_num')).toBe('2');
  });

  it('取得後に、条件に正確に合うものだけを残す', () => {
    expect(matchesConfig(room, config)).toBe(true);
    expect(matchesConfig({ ...room, rent: 260000 }, config)).toBe(false);
    expect(matchesConfig({ ...room, layout: '1K' }, config)).toBe(false);
    expect(matchesConfig({ ...room, area: 29.9 }, config)).toBe(false);
    expect(matchesConfig({ ...room, access: [{ ...room.access[0], walk: 25 }] }, { ...config, walkMax: 15 })).toBe(false);
    expect(matchesConfig({ ...room, rent: 245000 }, { ...config, inclFee: true })).toBe(false);
  });
});

describe('D-ROOM の物件をアップロード用に小さくして戻す', () => {
  it('掲載元と URL が保たれる', () => {
    const droom = {
      id: 'd7000001', source: 'droom', url: 'https://www.droom-daiwaliving.net/700000001-001-108/', name: '架空レジデンス', room: '108',
      ward: '江戸川区', address: '東京都江戸川区架空町2', access: [{ line: '東西線', station: '葛西', walk: 10 }], rent: 172000, fee: 7500,
      deposit: 0, keyMoney: 344000, layout: '2LDK', layoutLabel: '2LDK', area: 50.67, age: 2, type: 'apartment', structure: '軽量鉄骨造',
      floor: 1, floors: 3, direction: '北', twoOk: null, features: ['bt', 'nodep'], firstSeen: null, moveIn: '2026年12月下旬',
      plan: 'https://img.example/layout/7000001.jpg', image: 'https://img.example/building.jpg',
    };
    const meta = { source: 'suumo', updatedAt: '2026-11-30T00:00:00.000Z', areas: [], conditions: { features: [] } };
    const compact = compactDataset({ ...meta, properties: [droom] });
    expect(compact.properties[0].source).toBe('droom');
    const [back] = fromRaw(compact, Date.parse('2026-11-30T12:00:00.000Z')).properties;
    expect(back).toMatchObject({ source: 'droom', url: droom.url, room: '108', plan: droom.plan, image: droom.image, moveIn: '2026年12月下旬', deposit: 0 });
  });
});
