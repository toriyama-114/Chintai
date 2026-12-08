// テスト用: 実際のページと同じ構造を持つ、架空の物件だけで作ったページ

/** 値を __NUXT_DATA__ と同じ形（値の参照を番号で持つ配列）にする。外側はリアクティブな値の包みにする */
export function flatten(value) {
  const out = [];
  const add = (v) => {
    const i = out.length;
    out.push(null);
    if (v === null || typeof v !== 'object') out[i] = v;
    else if (Array.isArray(v)) out[i] = v.map(add);
    else out[i] = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, add(x)]));
    return i;
  };
  out.push(['ShallowReactive', 1]);
  add(value);
  return out;
}

export const page = (data, body = '') =>
  `<!DOCTYPE html><html><body>${body}<script type="application/json" data-nuxt-data="nuxt-app" id="__NUXT_DATA__">${JSON.stringify(flatten({ data }))}</script></body></html>`;

/** 一覧の部屋 */
export const room = (over = {}) => ({
  propertyCode: '4X100001',
  rent: 18.5,
  managementFee: '10,000円',
  initialCostLabel: '敷金/礼金/保証金',
  initialCost: '1ヶ月/-/-',
  propertyDetailLeasePath: '/rent/bkdetail/4X100001/',
  otherPropertyInfo: '5階 / 2LDK / 55.2㎡ / 南東向き',
  tags: [],
  propertyImage: { url: '//img.example/plan-1.jpg', altTitle: '間取図' },
  isDeleted: false,
  ...over,
});

/** 一覧の建物 */
export const building = (rooms, over = {}) => ({
  propertyImage: { url: '//img.example/building-1.jpg', altTitle: '外観' },
  buildingName: '架空パークハウス',
  buildingInfos: ['目黒区架空町２丁目', '東急目黒線 不動前駅 徒歩6分', '2016年04月 築'],
  tags: [{ content: '分譲賃貸マンション', gray: false, grayLight: true, red: false }],
  properties: rooms,
  ...over,
});

/** 区の一覧のページ */
export const listPage = (buildings, { total = 99, lastPage = 1, cityList = [{ code: '13110', name: '目黒区', prefectureCode: '13', propertyCount: 12 }] } = {}) =>
  page({
    getCityPropertyIndexLeasePageData: {
      cityList,
      propertyIndexLeaseProps: {
        propertyIndexLeaseHeaderProps: { title: '東京都 目黒区の賃貸物件情報', totalCount: total, lastIndex: 30 },
        propertyIndexLeaseCardPropsList: { leasePropertyPages: [{ leaseProperties: buildings }] },
        propertyIndexLeasePaginationProps: { displayedBuildingCount: 30, selectedPageNumber: 1, lastPageNumber: lastPage },
      },
    },
  });

/** 市区町村を選ぶページ（埋め込みデータに区の表が無く、リンクだけがある） */
export const citiesPage = (cities) =>
  page(
    { other: { title: '東京都の賃貸物件を市区町村から探す' } },
    cities.map(([code, name, count]) => `<a href="/rent/area/prefecture/13/city/${code}/" class="link"><span>${name}</span><span>${count}</span></a>`).join(''),
  );

/** 詳細ページ */
export const detailPage = ({ data = {}, rows = { 建物構造: '鉄筋コンクリート造', 向き: '南東', 入居可能時期: '即時', 駐車場: '空無' }, equipment = ['浴室トイレ別', '追焚き可', 'ウォークイン クローゼット', 'TVモニタ付インターホン', '二人入居可'] } = {}) =>
  page(
    {
      'x-1': {
        leasePropertyData: {
          propertyCode: '4X100001',
          buildingName: '架空パークハウス',
          story: 7,
          floorNumber: 5,
          balconyDirection: 'SE',
          deletedFlag: false,
          transportations: [
            { railway: { name: '東急目黒線' }, station: { name: '不動前' }, accessMinutes: 6, busRidingMinutes: null },
            { railway: { name: 'JR山手線' }, station: { name: '目黒' }, accessMinutes: 3, busRidingMinutes: 8, busAccessMinutes: 3 },
            { railway: { name: 'JR山手線' }, station: { name: '五反田' }, accessMinutes: 4, busRidingMinutes: null },
          ],
          ...data,
        },
      },
    },
    `<section class="property-detail-lease-recommend-point"><h3>設備</h3><ul class="feature">${equipment.map((e) => `<li class="body-display"><!--[-->${e}<!--]--></li>`).join('')}</ul></section>
<table>${Object.entries(rows)
      .map(([k, v]) => `<tr class="table-row"><td class="table-header label"><!--[-->${k}<!--]--></td><td class="table-data content"><span class="break-line">${v}</span></td></tr>`)
      .join('')}</table>`,
  );
