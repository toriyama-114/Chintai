// テスト用: 実際のページと同じ構造を持つ、架空の物件だけで作ったページ
export const page = (pageProps) =>
  `<!DOCTYPE html><html><body><div id="__next"></div><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps }, page: '/x' })}</script></body></html>`;

/** 検索結果の 1 部屋 */
export const listing = (over = {}) => ({
  propertyFullId: '300000000000001000001',
  price: { number: 150000, unit: 'YEN' },
  manageCost: { number: 8000, unit: 'YEN' },
  securityDeposit: { unit: 'MONTH', number: 1 },
  keyMoney: { unit: 'YEN', number: 75000 },
  housePlan: '2LDK',
  floor: '3階',
  roomNumber: '301号室',
  roomArea: 52.3,
  buildingKind: 'MANSION',
  housePlanImage: { url: 'https://img.example/plan-1.jpg' },
  exteriorImage: { url: 'https://img.example/room-1.jpg' },
  isMoveInStatusAvailable: true,
  ...over,
});

/** 検索結果の 1 棟 */
export const building = (properties, over = {}) => ({
  code: 'B000000001',
  name: '架空レジデンス',
  exteriorImage: { url: 'https://img.example/building-1.jpg' },
  age: '築12年',
  story: 5,
  underStory: 0,
  mainTransportationText: '東横線 中目黒駅 徒歩8分',
  address: '東京都目黒区架空町２丁目',
  properties,
  ...over,
});

/** 検索結果のページ */
export const listPage = (buildings, { offset = 0, totalCount = buildings.length } = {}) =>
  page({ type: 'success', buildingSearchResult: { buildings, pageInfo: { offset, limit: 20, totalCount } } });

/** 詳細ページ */
export const detailPage = (over = {}) =>
  page({
    type: 'success',
    property: {
      propertyFullId: '300000000000001000001',
      roomNumber: '301号室',
      story: 5,
      buildingStructure: 'REINFORCED_CONCRETE',
      windowDirection: 'SOUTH_EAST',
      availableDate: '2027年1月中旬',
      transportations: [
        { type: 'TRAIN_BUS_WALKING', lineStation: { line: { name: '山手線' }, station: { name: '渋谷駅' } }, busMinutesFromStation: 10, walkingMinutesFromBusStop: 3 },
        { type: 'TRAIN_WALKING', lineStation: { line: { name: '東横線' }, station: { name: '祐天寺駅' } }, walkingMinutesFromStation: 12 },
        { type: 'TRAIN_WALKING', lineStation: { line: { name: '東横線' }, station: { name: '中目黒駅' } }, walkingMinutesFromStation: 8 },
      ],
      propertyFeatures: [
        { kind: 'A', label: '二人可', value: true },
        { kind: 'B', label: 'バス・トイレ別', value: true },
        { kind: 'B', label: '追い焚き', value: true },
        { kind: 'B', label: 'ガスコンロ２口以上', value: true },
        { kind: 'B', label: 'TV付インターホン', value: true },
        { kind: 'B', label: '宅配ボックス', value: true },
      ],
      isSeparatedBathAndToilet: true,
      isAutolock: true,
      isParking: false,
      isFreeInternet: false,
      ...over,
    },
  });

/** 路線の一覧のページ */
export const linePage = () =>
  page({
    prefecture: {
      lineGroups: [
        {
          name: '架空鉄道',
          lines: [
            {
              code: '1',
              name: '東横線',
              lineStations: [
                { station: { code: '100', name: '中目黒' } },
                { station: { code: '300', name: '祐天寺' } },
              ],
            },
            {
              code: '2',
              name: '日比谷線',
              lineStations: [
                { station: { code: '200', name: '中目黒' } },
                { station: { code: '100', name: '中目黒' } },
              ],
            },
          ],
        },
      ],
    },
  });
