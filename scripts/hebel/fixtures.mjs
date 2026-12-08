// テスト用: 実際のページと同じ構造を持つ、架空の物件だけで作ったページ

/** 検索結果の部屋の行 */
export const row = ({ code = 'B70000001101', room = '101号室', rent = '15.2', fee = '0.9万円', deposit = '1ヶ月', keyMoney = 'なし', floor = '1階', layout = '2LDK', area = '55.20m²', day = '2027年<br class="for_pc">1月中旬', features = ['ペット共生'], plan = 'https://img.example/plan-101.jpg' } = {}) => `
<tr class="property-detail_table-body-inner">
 <td class="property-detail_table-input"><label class="hr-ck" for=""><input type="checkbox" name="" value="" class="js-checkbox" data-value="${code}" onClick="x(this)"></label></td>
 <td class="property-detail_table-thum-wrap"><div class="property-detail_table-thum">
  <a href="#property-detail-item_X-room_${code}" class="js-modal-inline"><img src=${plan} alt=""><div class="property-detail_table-thum-svg"></div></a>
  <div id="property-detail-item_X-room_${code}" class="property-detail_modal"><p class="property-detail_modal-heading">${room}</p></div>
 </div></td>
 <td class="property-detail_table-num-wrap"><a href="/hebel-rooms/search/detail/?clientcorp_room_cd=${code}"><div><p class="property-detail_table-num">${room}</p></div></a></td>
 <td class="property-detail_table-price-wrap"><a href="#">
  <p class="property-detail_table-price"> <em>${rent}</em>万円</p>
  <p class="property-detail_table-price"> <span class="for_sp">（共益費：</span>${fee} <span class="for_sp">）</span> </p>
 </a></td>
 <td class="property-detail_table-deposit-wrap"><a href="#"><div>
  <p class="property-detail_table-deposit"> <span class="property-detail_table-deposit-text">${deposit}</span> </p>
  <p class="property-detail_table-deposit"> <span class="property-detail_table-deposit-text">${keyMoney}</span> </p>
 </div></a></td>
 <td class="property-detail_table-floor-wrap"><a href="#"><p class="property-detail_table-floor">
  <span class="property-detail_table-floor-text">${floor}</span> <span class="property-detail_table-floor-text">${layout}</span> <span class="property-detail_table-floor-text">${area}</span>
 </p></a></td>
 <td class="property-detail_table-day"> <a href="#">${day}</a> </td>
 <td class="property-detail_table-feature">${features.map((f) => `<span class="property-detail_table-feature-text">${f}</span>`).join('')}</td>
</tr>`;

/** 検索結果の建物 */
export const building = (rows, { name = '【わんにゃん】架空ヘーベルメゾンＡ', address = '東京都目黒区架空町２丁目12ー3', access = 'ＪＲ山手線 目黒駅 歩8分/東急目黒線 不動前駅 歩6分', builtLabel = '［築年］', built = '2018年3月', features = ['バス・トイレ別', 'オートロック', '無料インターネット'] } = {}) => `
<div class="property-detail-wrap"><div class="property-detail">
 <div class="property-detail_head"><p class="property-detail_heading">${name}</p></div>
 <div class="property-detail_media">
  <div class="property-detail_media-thum"><img src="https://img.example/building.jpg" alt="" class="object-fit-img-cover"></div>
  <div class="property-detail_media-text-area"><div class="property-detail_media-box">
   <p class="property-detail_media-address">${address}</p>
   <dl class="property-detail_media-dl"><dt class="property-detail_media-dt ">［駅近］</dt><dd class="property-detail_media-dd"><span class="property-detail_media-dd-inner">${access}</span></dd></dl>
   <dl class="property-detail_media-dl"><dt class="property-detail_media-dt ">${builtLabel}</dt><dd class="property-detail_media-dd"><span class="property-detail_media-dd-inner">${built}</span></dd></dl>
  </div>
  <ul class="property-detail_media-list">${features.map((f) => `<li class="property-detail_media-item">${f}</li>`).join('')}</ul>
 </div></div>
 <div class="property-detail-table-wrap"><table class="property-detail-table js-table"><tbody class="property-detail_table-body">${rows.join('')}</tbody></table></div>
</div></div>`;

/** 検索結果のページ */
export const listPage = (buildings, { next = false } = {}) => `<!DOCTYPE html><html><body>
<p class="search-results_right"><span class="search-results_right-num">1</span>|&nbsp; <em>3</em>&nbsp;ページ</p>
${buildings.join('')}
<ul class="pager">${next ? '<li><a class="pager-next" href="?start=2">&rsaquo;</a></li>' : ''}</ul>
</body></html>`;

/** 詳細ページ（前半に検索条件の欄があり、同じ見出しが先に出てくる） */
export const detailPage = ({ kind = 'マンション', floors = '1階／3階建て・9戸', direction = '南西', structure = '鉄骨', conditions = '子供可 / 二人入居可', equipment = 'バストイレ別／追焚給湯／洗面所独立／TVモニター付きインターホン／宅配BOX', parking = '有敷地内', moveIn = '2027年1月中旬' } = {}) => `<!DOCTYPE html><html><body>
<table><tr><th>間取り</th><td>1R・1K 1DK</td></tr><tr><th>アクセス</th><td>5分以内</td></tr></table>
<table>
 <tr><th>物件種別</th><td>${kind}</td></tr>
 <tr><th>階数・総戸数</th><td>${floors}</td></tr>
 <tr><th>入居時期</th><td>${moveIn}</td></tr>
 <tr><th>向き</th><td>${direction}</td></tr>
 <tr><th>駐車場</th><td>${parking}</td></tr>
 <tr><th>構造</th><td>${structure}</td></tr>
 <tr><th>入居条件</th><td>${conditions.replace(/ \/ /g, '<br>')}</td></tr>
 <tr><th>建物番号</th><td>B70000001101</td></tr>
 <tr><th>設備</th><td>${equipment}</td></tr>
</table></body></html>`;
