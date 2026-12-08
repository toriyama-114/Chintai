// テスト用: 実際のページと同じ構造を持つ、架空の物件だけで作ったページ

const images = (code) =>
  JSON.stringify({
    uniqCh: code,
    thumbImageInfoList: [
      { imageUrl: `//img.example/M${code}.jpg?id=1`, imageTitle: ' 間取り図写真' },
      { imageUrl: `//img.example/${code}_1.jpg?id=1`, imageTitle: '外観' },
      { imageUrl: `//img.example/${code}_2_1.jpg?id=1`, imageTitle: 'リビング' },
    ],
  }).replace(/"/g, '&quot;');

/** 検索結果の部屋 */
export const item = ({ code = '700001_0101', floor = '1階', rent = '15.2', fee = '8,000', deposit = '15.2<span class="sm">万円</span>', keyMoney = '-', layout = '2LDK/55.2㎡' } = {}) => `
<li class="prpty-items__item " style="" data-result-item >
 <input type="hidden" class="modal-image-url" value="${images(code)}">
 <div class="prpty-items__check-area"><input class="checkbox jsChk" type="checkbox" name="requestInfo.uniqCh[${code}]" value="${code}" /></div>
 <div class="prpty-items__right" data-hover-wrap><div class="prpty-items__body">
  <a class="prpty-items__link-area" href="/rentDetail/${code}.html" data-hover target="_blank">
   <div class="prpty-items__height-area">
    <div class="txt"> <span class="sm"> ${floor} </span> </div>
   </div>
   <div class="prpty-items__center">
    <div class="prpty-items__price">
     <div class="main">${rent}<span class="sm">万円</span></div>
     <div class="sub"> <span><span class="sm">共益費</span></span><span class="num">${fee}</span><span class="sm">円</span> </div>
    </div>
    <div class="center">
     <div class="prpty-items__dk">
      <span class="square">敷</span>
      <span
       class="num">${deposit}</span>
     </div>
     <div class="prpty-items__dk">
      <span class="square">礼</span>
      <span
       class="num">${keyMoney}</span>
     </div>
     <div class="prpty-items__layout-info"> ${layout} </div>
    </div>
   </div>
  </a>
 </div></div>
</li>`;

/** 検索結果の建物 */
export const building = (items, { kind = 'マンション', name = '架空レジデンス', address = '東京都目黒区架空町２丁目１２−３', access = '東急目黒線 「不動前駅」 徒歩6分 / JR山手線 「目黒駅」 バス（架空バス）8分 「架空町」 徒歩2分', info = '2016年4月/オートロック' } = {}) => `
<section class="result-list__item" data-result-item-wrap>
 <div class="result-list__top">
  <div class="result-list__img-area"><span style="display:block; background:url(//img.example/building.jpg?id=1) center 50% no-repeat;"><img src="/spacer.gif" alt="外観" /></span></div>
  <div class="result-list__txt-area">
   <div class="result-list__ttl-area"><div class="result-list__type">${kind}</div><h2 class="result-list__ttl"><a href="/libraryDetail/x.html?view=rent"> ${name} </a></h2></div>
   <ul class="mt20">
    <li class="result-list__info-item"><span class="icn"><img src="/map-point.svg" alt="住所" width="17" height="17" /></span> ${address} </li>
    <li class="result-list__info-item"><span class="icn"><img src="/access_green.svg" alt="交通" width="17" height="17" /></span>${access} </li>
    <li class="result-list__info-item"><span class="icn"><img src="/info.svg" alt="インフォメーション" width="17" height="17" /></span> ${info} </li>
   </ul>
  </div>
 </div>
 <ul class="prpty-items mt20" data-check-item="panel">${items.join('')}</ul>
</section>`;

/** 検索結果のページ。buildingsTotal は該当する建物の数 */
export const listPage = (buildings, { rooms = 99, buildingsTotal = buildings.length } = {}) => `<!DOCTYPE html><html><body>
<div class="count">物件リスト表示 <span>${rooms}</span> 件 ( <span>${buildingsTotal}</span> 棟 )</div>
<form id="result-main" action="" class="result-list"><div class="tmpGroupListData">${buildings.join('')}</div></form>
</body></html>`;

/** 都道府県の路線の一覧 */
export const linesPage = (lines) => `<html><body>${lines.map(([code, name]) => `<a href="/rent/railroad/0/13/${code}">${name}</a>`).join('')}<a href="/rent/railroad/1/13/999">店舗の路線</a></body></html>`;

/** 路線の駅の一覧 */
export const stationsPage = (line, stations) => `<html><body>${stations.map(([code, name]) => `<a href="/rent/railroad/0/13/${line}/${code}">${name}</a>`).join('')}</body></html>`;

/** 詳細ページ */
export const detailPage = ({ floors = '5階建ての3階', direction = '南東', structure = '鉄筋コンクリート造', features = '二人入居可 ペット相談可', moveIn = '2027年1月 中旬 空室状況について質問する', parking = 'なし' } = {}) => `<!DOCTYPE html><html><body>
<table>
 <tr><th>所在階</th><td>${floors}</td></tr>
 <tr><th>向き</th><td>${direction}</td></tr>
 <tr><th>建物・立地</th><td>宅配ボックス 駐輪場 都市ガス</td></tr>
 <tr><th>セキュリティ</th><td>TVモニター付きインターホン</td></tr>
 <tr><th>キッチン</th><td>システムキッチン ガスコンロ(２口)</td></tr>
 <tr><th>バス・トイレ</th><td>バス・トイレ別 追い焚き風呂 独立洗面台</td></tr>
 <tr><th>特徴</th><td>${features}</td></tr>
 <tr><th>部屋種別</th><td>マンション</td></tr>
 <tr><th>階数</th><td>${floors}</td></tr>
 <tr><th>建物構造</th><td>${structure}</td></tr>
 <tr><th>入居可能日</th><td>${moveIn}</td></tr>
 <tr><th>駐車場</th><td>${parking} 駐車場について質問する</td></tr>
 <tr><th>管理コード</th><td>1234567 （700001_0101）</td></tr>
</table></body></html>`;
