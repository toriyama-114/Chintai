import { describe, expect, it } from 'vitest';
import { isAllowed, parseRobots } from './client.mjs';
import { normalizeLayout, parseAccess, parseDetail, parseFloor, parseFloors, parseList, parseMoney } from './parse.mjs';

// 実際のページと同じ構造を持つ、架空の物件だけで作ったテスト用 HTML
const room = ({ id, floor, rent, fee, dep, key, madori, area, isNew = false }) => `
<tbody>
<tr class="js-cassette_link">
<td class="cassetteitem_other-checkbox ${isNew ? 'cassetteitem_other-checkbox--newarrival ' : ''}js-cassetteitem_checkbox">
<input type="checkbox" name="bc" value="1${id}"></td>
<td><div class="casssetteitem_other-thumbnail"><img src="data:x" rel="https://img.example/${id}_co.jpg" alt="" class="casssetteitem_other-thumbnail-img js-scrollLazy"></div></td>
<td>
  ${floor}</td>
<td><ul>
<li><span class="cassetteitem_price cassetteitem_price--rent"><span class="cassetteitem_other-emphasis ui-text--bold">${rent}</span></span></li>
<li><span class="cassetteitem_price cassetteitem_price--administration">${fee}</span></li></ul></td>
<td><ul>
<li><span class="cassetteitem_price cassetteitem_price--deposit">${dep}</span></li>
<li><span class="cassetteitem_price cassetteitem_price--gratuity">${key}</span></li></ul></td>
<td><ul>
<li><span class="cassetteitem_madori">${madori}</span></li>
<li><span class="cassetteitem_menseki">${area}m<sup>2</sup></span></li></ul></td>
<td class="ui-text--midium ui-text--bold"><a href="/chintai/jnc_${id}/?bc=1${id}" target="_blank" class="js-cassette_link_href cassetteitem_other-linktext">詳細を見る</a></td>
</tr>
</tbody>`;

const building = (title, rooms) => `
<div class="cassetteitem">
<div class="cassetteitem-detail"><div class="cassetteitem_object"><div class="cassetteitem_object-item">
<img class="js-linkImage" alt="" rel="https://img.example/building_gw.jpg" src="data:x" /></div></div>
<div class="cassetteitem_content">
<div class="cassetteitem_content-label"><span class="ui-pct ui-pct--util1">賃貸マンション</span></div>
<div class="cassetteitem_content-title">${title}</div>
<ul class="cassetteitem_detail">
<li class="cassetteitem_detail-col1">東京都目黒区架空町１</li>
<li class="cassetteitem_detail-col2">
<div class="cassetteitem_detail-text">ＪＲ山手線/渋谷駅 バス10分 (バス停)架空橋 歩3分</div>
<div class="cassetteitem_detail-text">東急東横線/学芸大学駅 歩12分</div>
<div class="cassetteitem_detail-text">東急東横線/祐天寺駅 歩6分</div>
</li>
<li class="cassetteitem_detail-col3"><div>築8年</div><div>地下1地上5階建</div></li>
</ul></div></div>
<div class="cassetteitem-item"><table class="cassetteitem_other"><thead><tr><th>階</th></tr></thead>
${rooms.map(room).join('')}
</table></div></div>`;

const LIST = `<html><body><div class="paginate_set-hit"> 1,234<span>件</span></div>
${building('テスト架空レジデンス', [
  { id: '000000000101', floor: '3階', rent: '14.8万円', fee: '8000円', dep: '14.8万円', key: '-', madori: '1LDK', area: '40.5', isNew: true },
  { id: '000000000102', floor: '3階', rent: '14.8万円', fee: '8000円', dep: '14.8万円', key: '-', madori: '1LDK', area: '40.5' },
  { id: '000000000103', floor: '5階', rent: '21万円', fee: '-', dep: '-', key: '21万円', madori: '2SLDK', area: '62' },
])}
${building('架空コーポ', [{ id: '000000000201', floor: '1-2階', rent: '9.9万円', fee: '3000円', dep: '-', key: '-', madori: 'ワンルーム', area: '25.01' }])}
</body></html>`;

describe('一覧ページの解析', () => {
  const { rooms, buildings, total } = parseList(LIST);

  it('建物数と該当件数を読む', () => {
    expect(buildings).toBe(2);
    expect(total).toBe(1234);
  });

  it('同じ部屋の重複掲載を 1 件にまとめる', () => {
    expect(rooms.map((r) => r.id)).toEqual(['s000000000101', 's000000000103', 's000000000201']);
  });

  it('部屋の項目を読み取る', () => {
    expect(rooms[0]).toMatchObject({
      url: 'https://suumo.jp/chintai/jnc_000000000101/',
      name: 'テスト架空レジデンス',
      address: '東京都目黒区架空町1',
      type: 'mansion',
      age: 8,
      floors: 5,
      floor: 3,
      rent: 148000,
      fee: 8000,
      deposit: 148000,
      keyMoney: 0,
      layout: '1LDK',
      layoutLabel: '1LDK',
      area: 40.5,
      isNew: true,
      plan: 'https://img.example/000000000101_co.jpg',
      image: 'https://img.example/building_gw.jpg',
    });
    expect(rooms[1]).toMatchObject({ rent: 210000, fee: 0, keyMoney: 210000, layout: '2LDK', layoutLabel: '2SLDK', isNew: false });
    expect(rooms[2]).toMatchObject({ layout: '1R', floor: 1, area: 25.01 });
  });

  it('最寄り駅は徒歩で近い順、バス便は最後', () => {
    expect(rooms[0].access).toEqual([
      { line: '東急東横線', station: '祐天寺', walk: 6 },
      { line: '東急東横線', station: '学芸大学', walk: 12 },
      { line: 'JR山手線', station: '渋谷', walk: 13, bus: true },
    ]);
  });
});

describe('項目ごとの解析', () => {
  it('金額', () => {
    expect(parseMoney('17.5万円')).toBe(175000);
    expect(parseMoney('20000円')).toBe(20000);
    expect(parseMoney('-')).toBe(0);
  });

  it('階・階建', () => {
    expect(parseFloor('B1階')).toBe(-1);
    expect(parseFloor('-')).toBeNull();
    expect(parseFloors('平屋')).toBe(1);
    expect(parseFloors('2階建')).toBe(2);
  });

  it('間取りの区分', () => {
    expect(normalizeLayout('ワンルーム')).toBe('1R');
    expect(normalizeLayout('1SK')).toBe('1K');
    expect(normalizeLayout('3SLDK')).toBe('3LDK');
    expect(normalizeLayout('5LDK')).toBe('4LDK');
    expect(normalizeLayout('4DK')).toBe('4LDK');
  });

  it('駅のない交通は無視する', () => {
    expect(parseAccess('車で10分')).toBeNull();
  });
});

describe('詳細ページの解析', () => {
  const detail = (conditions) =>
    parseDetail(`<table><tr><th>向き</th><td>南東</td></tr><tr><th>構造</th><td>鉄筋コン</td></tr>
      <tr><th>入居</th><td>即入居可</td></tr><tr><th>条件</th><td>${conditions}</td></tr>
      <tr><th>保証会社</th><td>利用必</td></tr><tr><th>駐車場</th><td>-</td></tr></table>
      <h2>部屋の特徴・設備</h2><ul><li>バストイレ別、エアコン、オートロック、室内洗濯置、洗面化粧台、２口コンロ、宅配ボックス、追焚機能浴室</li></ul>`);

  it('設備をこだわり条件に対応づける', () => {
    const d = detail('二人入居可');
    expect(d.features).toEqual(expect.arrayContaining(['bt', 'ac', 'al', 'wash', 'sink', 'stove2', 'box', 'reheat', 'south', 'now']));
    expect(d).toMatchObject({ structure: '鉄筋コン', direction: '南東', guarantee: '利用必', parking: null });
  });

  it('二人入居の可否を条件欄から判定する', () => {
    expect(detail('二人入居可').twoOk).toBe(true);
    expect(detail('二人入居相談/ペット相談').twoOk).toBe(true);
    expect(detail('二人入居不可').twoOk).toBe(false);
    expect(detail('単身者限定').twoOk).toBe(false);
    expect(detail('単身者可').twoOk).toBeNull();
    expect(detail('-').twoOk).toBeNull();
  });
});

describe('robots.txt', () => {
  const rules = parseRobots(`User-agent: *
Disallow: /chintai/bc_*/printout/
Disallow: /*?*sort=
Disallow: /map/chintai/
Allow: /map/chintai/ok/

User-agent: bingbot
Disallow: /`);

  it('User-agent: * のルールだけを読む', () => {
    expect(rules).toHaveLength(4);
  });

  it('禁止されたパスを判定する', () => {
    expect(isAllowed(rules, '/jj/chintai/ichiran/FR301FC001/?ar=030&sc=13110&page=2')).toBe(true);
    expect(isAllowed(rules, '/chintai/jnc_000000000101/')).toBe(true);
    expect(isAllowed(rules, '/chintai/tokyo/sc_meguro/?page=2&sort=1')).toBe(false);
    expect(isAllowed(rules, '/chintai/bc_123/printout/')).toBe(false);
    expect(isAllowed(rules, '/map/chintai/x')).toBe(false);
    expect(isAllowed(rules, '/map/chintai/ok/x')).toBe(true);
  });
});
