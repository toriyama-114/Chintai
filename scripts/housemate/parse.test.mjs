import { afterEach, describe, expect, it, vi } from 'vitest';
import { fromRaw } from '../../src/data/dataset.ts';
import { compactDataset } from '../compact.mjs';
import { createClient } from '../suumo/client.mjs';
import { buildHousemateListPath, nearestIsOneOf, resolveStations, toHousemateProperty } from './fetch.mjs';
import { parseHousemateDetail, parseHousemateLines, parseHousemateList, parseHousemateListAccess, parseHousemateStations } from './parse.mjs';

// 実際のページと同じ構造を持つ、架空の物件だけで作ったテスト用 HTML
const info = (label, value) => `
<table class="normalTable03"><col width="30%" /><col width="70%" />
<tr>
<th class="level01">${label}</th>
<td>${value}</td>
</tr>
</table>`;

const roomRow = ({ id, floor, rent, fee, layout, area, icons = [] }) => `
<tr>
<td class="checkIc level01"><input type="checkbox" name="room_cd" value="${id}" class="roomCd" /></td>
<td>${floor}階</td>
<td class="price"><span><em>${rent}</em>万円</span><br />
（${fee}）</td>
<td class="deposit">無/1ヶ月<br />
[<span>無</span>]</td>
<td>${layout}</td>
<td>${area}m<sup>2</sup></td>
<td class="img"><a href="javascript:void(0)" class="clipAdd"><!-- ${id} --><img src="/common/images/com_bt23.gif" width="50" height="50" alt="追加" class="rollover" /></a></td>
<td class="img">
<ul class="facilitiesIconList">${icons.map((alt) => `<li><img src="/common/images/floor05.gif" width="80" height="20" alt="${alt}" /></li>`).join('')}</ul> </td>
<td class="img">
<span class="btn"><a href="/detail/room/${id}" class="detailLink" target="_blank"><img src="/common/images/com_bt57.gif" width="108" height="50" alt="詳細をみる" /></a></span>
</td>
</tr>`;

const building = ({ name, address, access, built, rooms }) => `
<div class="individualArea">
<div class="titleArea">
<h1 class="detailHeaing01"><span class="titleIcon"></span><span class="titleInner">${name}</span></h1>
</div>
<div class="infoArea coltype02">
<div class="colLeft"><ul>
<li><span class="imgWrap04"><img src="https://img.example/photo/1_large.jpg" alt="" /></span></li>
</ul></div>
<div class="colRight">
${info('所在地', `<span class="fontNormal">${address}</span>`)}
${info('交通', access)}
${info('築年月／建物階数', `<span class="fontNormal">${built}</span>`)}
${info('取扱店舗', '<span class="fontNormal">架空店</span>')}
</div>
</div>
<table class="normalTable02 houseList resultTable">
<thead><tr class="title"><th class="level01"><span>チェック</span></th><th class="level01"><span>階数</span></th></tr></thead>
<tbody>${rooms.map(roomRow).join('')}
</tbody>
</table>
<!-- individualArea -->
</div>`;

const listPage = (buildings, { total = 3, next = null } = {}) => `
<div id="contents" class="leftNavi">
<div id="main"><div class="section"><div class="leadArea">
<p class="resultTxt"><span><em>${total}</em>件</span>見つかりました</p>
</div>
${buildings.map(building).join('')}
<div class="pager02"><ul>
${next ? `<li class="next"><a href="/look/result?pref_cd=13&amp;railway_line_cd=2345&amp;station_cd=2345170&amp;count=20&amp;order=1&amp;orderfield=4&amp;vacant_div=3%2C4&amp;start=${next}">次へ</a></li>` : ''}
</ul></div>
</div></div></div>`;

const NOW = new Date('2026-12-08T00:00:00+09:00');

const LIST = listPage(
  [
    {
      name: 'カクウレジデンス',
      address: '東京都目黒区架空町２丁目14-5',
      access: '<span class="normal">東横線</span> 中目黒 徒歩6分',
      built: '2022年01月／地上6階地下0階建て',
      rooms: [
        { id: 7000001, floor: 5, rent: '17.6', fee: '+15,000円', layout: '2LDK', area: '55.52', icons: ['即入居可'] },
        { id: 7000002, floor: 6, rent: '18', fee: '管理費なし', layout: '2SLDK', area: '60.1' },
      ],
    },
    {
      name: 'カクウハイツ',
      address: '東京都目黒区架空町６番19号',
      access: '<span class="normal">田園都市線</span> 三軒茶屋 バス8分 架空橋停 徒歩3分',
      built: '2014年2月／地上2階建て',
      rooms: [{ id: 7000003, floor: 2, rent: '11.65', fee: '+4,100円', layout: '1LDK', area: '38.86', icons: ['新築'] }],
    },
  ],
  { next: 21 },
);

describe('検索結果のページ', () => {
  it('建物ごとの部屋を、建物の情報を付けて取り出す', () => {
    const result = parseHousemateList(LIST, NOW);
    expect(result).toMatchObject({ buildings: 2, total: 3, more: true, nextStart: 21 });
    expect(result.rooms).toHaveLength(3);
    expect(result.rooms[0]).toEqual({
      id: 'h7000001',
      url: 'https://www.housemate-navi.jp/detail/room/7000001',
      name: 'カクウレジデンス',
      address: '東京都目黒区架空町2',
      access: [{ line: '東横線', station: '中目黒', walk: 6 }],
      age: 4,
      floors: 6,
      floor: 5,
      rent: 176000,
      fee: 15000,
      layout: '2LDK',
      layoutLabel: '2LDK',
      area: 55.52,
      isNow: true,
      image: 'https://img.example/photo/1_large.jpg',
    });
  });

  it('管理費なしは 0 円、2SLDK は 2LDK の区分にする', () => {
    const room = parseHousemateList(LIST, NOW).rooms[1];
    expect(room).toMatchObject({ rent: 180000, fee: 0, layout: '2LDK', layoutLabel: '2SLDK', isNow: false });
  });

  it('「○番○号」の所在地を町名＋番までにそろえ、バス便は合計の分数にする', () => {
    const room = parseHousemateList(LIST, NOW).rooms[2];
    expect(room.address).toBe('東京都目黒区架空町6');
    expect(room.access).toEqual([{ line: '田園都市線', station: '三軒茶屋', walk: 11, bus: true }]);
  });

  it('「次へ」が無ければ最後のページ', () => {
    expect(parseHousemateList(listPage([], { total: 0 }), NOW)).toEqual({ rooms: [], buildings: 0, total: 0, more: false, nextStart: null });
  });

  it('交通を読み取れない欄は null', () => {
    expect(parseHousemateListAccess('<span class="normal">東横線</span> 中目黒')).toBeNull();
    expect(parseHousemateListAccess('')).toBeNull();
  });
});

const DETAIL = `
<div id="individualArea">
<div class="colLeft">
<div class="titleArea">
<h1 class="detailHeaing01">
<span class="titleIcon"><span class="kanriBt"><img height="30" width="140" alt="ハウスメイト管理物件" src="/detail/room/images/com_ic002.gif"></span></span>
<span class="titleInner">
カクウレジデンス 503</span>
</h1>
</div>
<div class="adressArea"><dl><dt>所在地</dt><dd>東京都目黒区架空町２丁目14-5</dd></dl></div>
<table class="normalTable02">
<tr>
<th class="level01">交通</th>
<th class="level01">賃料<span>（＋管理費）</span></th>
<th class="level01">物件種別</th>
<th class="level01">敷金／礼金</th>
</tr>
<tr>
<td>
<p class="route">東横線<span class="highlight01">祐天寺駅</span> 徒歩20分</p>
<p class="route">東横線<span class="highlight01">中目黒駅</span> 徒歩6分</p>
<p class="route">東横線<span class="highlight01">学芸大学駅</span> バス10分 架空橋停 徒歩2分</p>
</td>
<td><span class="searchHighlight01"><em>17.6万円</em></span><br />
（+15,000円）</td>
<td class="aC">マンション</td>
<td class="aC">1ヶ月／1.5ヶ月</td>
</tr>
<tr>
<th class="level01">間取り／専有面積</th>
<th class="level01">築年月</th>
<th class="level01">方位</th>
<th class="level01">保証金／敷引</th>
</tr>
<tr>
<td>2LDK／55.52m<sup>2</sup></td>
<td>2022年1月 </td>
<td>南東</td>
<td>無／無</td>
</tr>
</table>
<div id="photeArea"><div class="slider"><div class="mainSlide"><div class="inner">
<div class="slide">
<a href="https://img.example/photo/9_true.jpg" class="mainSlidePhoto" rel="group-mainPh" title="">
<img src="https://img.example/photo/9_large.jpg" alt=""/>
<span class="caption"></span>
</a>
</div>
</div></div></div></div>
<div class="section roomSection" id="ancinfo">
<h2 class="heading03"><span>カクウレジデンス 503の物件情報</span></h2>
<table class="normalTable02">
<tr>
<th class="level01 aL">建物構造</th>
<td class="aL">鉄筋コンクリート</td>
<th class="level01 aL">所在階／階数</th>
<td class="aL">5階／ 地上6階建て</td>
</tr>
<tr>
<th class="level01 aL">駐車場</th>
<td class="aL">有敷地内　料金（税込み）2.42万円</td>
<th class="level01 aL">総戸数</th>
<td class="aL">30戸</td>
</tr>
<tr>
<th class="level01 aL">引き渡し</th>
<td class="aL">即入居可</td>
<th class="level01 aL">現況</th>
<td class="aL">空室</td>
</tr>
<tr>
<th class="level01 aL">設備</th>
<td class="aL" colspan="3">給湯、ＢＴ別、追焚、浴室乾燥機、洗面所独立、温水洗浄便座、角部屋、バルコニー、ＴＶモニタ付ドアホン、オートロック、エレベーター、宅配ボックス、駐輪場、防犯カメラ、システムK、インターネット無料、エアコン、都市ガス、室内洗濯機置場、ガスコンロ三口設置済み</td>
</tr>
<tr>
<th class="level01 aL">入居条件</th>
<td class="aL" colspan="3">2人可、子供可、ルームシェア不可、ペット相談、楽器不可</td>
</tr>
</table>
</div>
<div class="section" id="anccontact">
<table><tr><th>備考</th><td>ご希望の連絡方法をご記入ください。</td></tr><tr><th>設備</th><td>床暖房</td></tr></table>
</div>
</div></div>`;

describe('詳細ページ', () => {
  const detail = parseHousemateDetail(DETAIL, 176000);

  it('交通を最寄りの駅から順に並べ、バス便は後ろに回す', () => {
    expect(detail.access).toEqual([
      { line: '東横線', station: '中目黒', walk: 6 },
      { line: '東横線', station: '祐天寺', walk: 20 },
      { line: '東横線', station: '学芸大学', walk: 12, bus: true },
    ]);
  });

  it('敷金・礼金の「○ヶ月」を金額に直し、種類・階・構造・向きを読む', () => {
    expect(detail).toMatchObject({
      title: 'カクウレジデンス 503',
      type: 'mansion',
      deposit: 176000,
      keyMoney: 264000,
      floor: 5,
      floors: 6,
      structure: '鉄筋コンクリート',
      direction: '南東',
      moveIn: '即入居可',
      image: 'https://img.example/photo/9_large.jpg',
    });
  });

  it('設備と入居条件を、こだわり条件と二人入居の可否に直す', () => {
    expect(detail.twoOk).toBe(true);
    expect([...detail.features].sort()).toEqual(
      ['ac', 'al', 'balcony', 'bike', 'box', 'bt', 'camera', 'citygas', 'corner', 'dryer', 'ev', 'gas', 'monitor', 'net', 'now', 'park', 'pet', 'reheat', 'sink', 'south', 'stove2', 'sysk', 'wash', 'washlet'].sort(),
    );
    // 問い合わせフォームの表（「設備」という見出しがあっても）は読まない
    expect(detail.features).not.toContain('heat');
  });

  it('二人入居不可・ペット飼育時だけの敷金・保証金を読み分ける', () => {
    const html = DETAIL.replace('2人可、', '2人入居不可、').replace('1ヶ月／1.5ヶ月', 'ペット飼育時、1ヶ月／無').replace('無／無', '10万円／無');
    expect(parseHousemateDetail(html, 176000)).toMatchObject({ twoOk: false, deposit: 100000, keyMoney: 0 });
    expect(parseHousemateDetail(DETAIL.replace('2人可、', ''), 176000).twoOk).toBeNull();
  });
});

describe('路線と駅の一覧', () => {
  it('路線の一覧から、路線コードと路線名を取り出す', () => {
    const html = `<ul><li><a href="/list/station/13/2345/">東横線 (590)</a></li><li><a href="/list/station/13/2353/">田園都市線 (602)</a></li>
<li><a href="/list/station/13/2345/">東横線 (590)</a></li></ul>`;
    expect(parseHousemateLines(html)).toEqual([
      { code: '2345', name: '東横線' },
      { code: '2353', name: '田園都市線' },
    ]);
  });

  it('駅の一覧から、駅コードと駅名を取り出す', () => {
    const html = `<li><input name="station_cd" type="checkbox" value="2345170" id="" class="checkbox">
<a href="/look/condition/?pref_cd=13&amp;railway_line_cd=2345&amp;station_cd=2345170&amp;start=1&amp;count=10&amp;order=1&amp;orderfield=4"><span>中目黒 （31）</span></a></li>
<li><input name="station_cd" type="checkbox" value="2345160" id="" class="checkbox">
<a href="/look/condition/?pref_cd=13&amp;railway_line_cd=2345&amp;station_cd=2345160&amp;start=1&amp;count=10&amp;order=1&amp;orderfield=4"><span>祐天寺 （12）</span></a></li>`;
    expect(parseHousemateStations(html)).toEqual([
      { line: '2345', code: '2345170', name: '中目黒' },
      { line: '2345', code: '2345160', name: '祐天寺' },
    ]);
  });

  it('駅名から、その名前の駅を通るすべての路線の駅コードを引く（表記ゆれは同じ駅として扱う）', () => {
    const table = [
      { line: '2199', code: '2199100', name: '渋谷', lineName: '山手線' },
      { line: '2358', code: '2358200', name: '渋谷', lineName: '銀座線' },
      { line: '2353', code: '2353190', name: '市ケ谷', lineName: '田園都市線' },
      { line: '2345', code: '2345170', name: '中目黒', lineName: '東横線' },
    ];
    const { targets, unknown } = resolveStations(['渋谷', '市ヶ谷', '渋谷', '架空'], table);
    expect(targets.map((s) => s.code)).toEqual(['2199100', '2358200', '2353190']);
    expect(unknown).toEqual(['架空']);
  });
});

describe('検索結果のパス', () => {
  const station = { line: '2345', code: '2345170' };

  it('取得条件を、サイトで指定できる広めの条件に直す', () => {
    const config = { rentMin: null, rentMax: 25, inclFee: false, layouts: ['1LDK', '2LDK'], areaMin: 32, areaMax: null, types: [], features: ['bt', 'f2'] };
    const q = new URLSearchParams(buildHousemateListPath(station, config, 21).split('?')[1]);
    expect(Object.fromEntries(q)).toEqual({
      pref_cd: '13',
      railway_line_cd: '2345',
      station_cd: '2345170',
      room_layout_type: '1LDK,1SLDK,2LDK,2SLDK',
      rent_amount_upper: '300000',
      square_lower: '30',
      equipment_and: 'BT_separate',
      count: '20',
      order: '1',
      orderfield: '4',
      vacant_div: '3,4',
      start: '21',
    });
  });

  it('条件が無ければ、駅と並び順だけを指定する', () => {
    const path = buildHousemateListPath(station, {});
    expect(path).toBe('/look/result?pref_cd=13&railway_line_cd=2345&station_cd=2345170&count=20&order=1&orderfield=4&vacant_div=3%2C4&start=1');
  });

  it('管理費込み・建物種別・面積の上限も指定する', () => {
    const q = new URLSearchParams(buildHousemateListPath(station, { rentMin: 12.3, inclFee: true, areaMax: 62, types: ['mansion', 'house'] }).split('?')[1]);
    expect(q.get('rent_amount_lower')).toBe('120000');
    expect(q.get('rent_total')).toBe('1');
    expect(q.get('square_upper')).toBe('70');
    expect(q.get('building_type')).toBe('1,3,4,5');
  });
});

describe('アプリが読む形への変換', () => {
  const room = { ...parseHousemateList(LIST, NOW).rooms[0], ward: '目黒区' };
  const detail = parseHousemateDetail(DETAIL, 176000);

  it('検索結果と詳細を合わせて 1 件の物件にする', () => {
    const p = toHousemateProperty(room, detail, { features: ['bt'] }, '2026-12-08');
    expect(p).toMatchObject({
      id: 'h7000001',
      source: 'housemate',
      name: 'カクウレジデンス',
      room: '503',
      ward: '目黒区',
      rent: 176000,
      fee: 15000,
      deposit: 176000,
      keyMoney: 264000,
      type: 'mansion',
      floor: 5,
      floors: 6,
      twoOk: true,
      firstSeen: '2026-12-08',
      plan: null,
      image: 'https://img.example/photo/1_large.jpg',
    });
    expect(p.access[0]).toEqual({ line: '東横線', station: '中目黒', walk: 6 });
    expect(p.features).toEqual(expect.arrayContaining(['bt', 'f2', 'now']));
    expect(p.features).not.toContain('top');
  });

  it('建物種別や必須の設備が合わない部屋は載せない', () => {
    expect(toHousemateProperty(room, detail, { types: ['apartment'] }, null)).toBeNull();
    expect(toHousemateProperty(room, detail, { features: ['heat'] }, null)).toBeNull();
  });

  it('サイトの検索で絞り込んだ設備は、設備欄に書かれていなくても「ある」として扱う', () => {
    const bare = { ...detail, features: detail.features.filter((f) => f !== 'bt') };
    expect(toHousemateProperty(room, bare, { features: ['bt'] }, null)?.features).toContain('bt');
  });

  it('アップロード用に小さくしても、アプリで元の物件に戻る', () => {
    const p = toHousemateProperty(room, detail, {}, null);
    const raw = { source: 'suumo', updatedAt: '2026-12-08T00:00:00Z', areas: [], conditions: {}, properties: [p] };
    const [back] = fromRaw(compactDataset(raw)).properties;
    expect(back).toMatchObject({ id: 'h7000001', source: 'housemate', url: 'https://www.housemate-navi.jp/detail/room/7000001', room: '503', plan: null });
  });
});

describe('robots.txt の無いサイト', () => {
  afterEach(() => vi.unstubAllGlobals());

  const respond = (status, body = '') => ({ status, ok: status >= 200 && status < 300, text: async () => body });

  it('robots.txt が 404 なら、禁止されたパスが無いものとして取得する', async () => {
    const seen = [];
    vi.stubGlobal('fetch', async (url) => {
      seen.push(url);
      return url.endsWith('/robots.txt') ? respond(404) : respond(200, 'ok');
    });
    const client = createClient({ origin: 'https://site.example', site: 'テスト', delayMs: 0 });
    await expect(client.get('/look/result?x=1')).resolves.toBe('ok');
    await expect(client.get('/detail/room/1')).resolves.toBe('ok');
    // robots.txt を確かめるのは最初の 1 回だけ
    expect(seen).toEqual(['https://site.example/robots.txt', 'https://site.example/look/result?x=1', 'https://site.example/detail/room/1']);
  });

  it('robots.txt を読めなかった（メンテナンス中など）ときは、取得しない', async () => {
    const seen = [];
    vi.stubGlobal('fetch', async (url) => {
      seen.push(url);
      return respond(503);
    });
    const client = createClient({ origin: 'https://site.example', site: 'テスト', delayMs: 0, retryDelayMs: 0 });
    await expect(client.get('/look/result?x=1')).rejects.toThrow('HTTP 503');
    expect(seen.every((url) => url.endsWith('/robots.txt'))).toBe(true);
  });
});

describe('最寄り駅での絞り込み', () => {
  const access = [
    { line: '東横線', station: '祐天寺', walk: 9 },
    { line: '東横線', station: '中目黒', walk: 6 },
    { line: '山手線', station: '渋谷', walk: 4, bus: true },
  ];

  it('徒歩がいちばん短い駅が、挙げた駅なら残す（バス便は徒歩の駅より後）', () => {
    expect(nearestIsOneOf(access, ['中目黒'])).toBe(true);
    expect(nearestIsOneOf(access, ['祐天寺', '三軒茶屋'])).toBe(false);
    expect(nearestIsOneOf(access, ['渋谷'])).toBe(false);
    expect(nearestIsOneOf([access[2]], ['渋谷'])).toBe(true);
  });

  it('同じ分数の駅が 2 つあれば、どちらでもよい。駅名の表記ゆれはそろえる', () => {
    const tie = [
      { line: '東横線', station: '祐天寺', walk: 6 },
      { line: '東横線', station: '中目黒', walk: 6 },
    ];
    expect(nearestIsOneOf(tie, ['中目黒'])).toBe(true);
    expect(nearestIsOneOf([{ line: '総武線', station: '市ケ谷', walk: 3 }], ['市ヶ谷駅'])).toBe(true);
    expect(nearestIsOneOf([], ['中目黒'])).toBe(false);
  });
});
