import { expect, it, vi } from 'vitest';
import { collectPlaces, geocode, groupPlaces, nearbyLookup, summarize, summarizeConcerns } from './nearby.mjs';

const origin = { lat: 35.7, lng: 139.81, title: '東京都墨田区錦糸一丁目' };
// 緯度 0.001 度が約 111m。北へ meters だけ離れた地点を作る。
const north = (meters, tags, extra = {}) => ({ type: 'node', lat: origin.lat + meters / 110940, lon: origin.lng, tags, ...extra });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const gsi = [{ geometry: { coordinates: [origin.lng, origin.lat] }, properties: { title: origin.title } }];

it('種類ごとに500m・800m以内の件数と、近い3件を距離つきでまとめる', () => {
  const lines = summarize([
    north(620, { shop: 'supermarket', name: 'ライフ', opening_hours: 'Mo-Su 09:30-23:00' }),
    north(30, { shop: 'supermarket', name: 'まいばすけっと' }),
    north(240, { shop: 'supermarket', brand: 'マルエツ' }),
    north(700, { shop: 'supermarket', name: '遠いスーパー' }),
    north(20, { shop: 'convenience', name: 'セブン-イレブン', opening_hours: '24/7' }),
    north(300, { shop: 'chemist' }),
    north(900, { amenity: 'pharmacy', name: '範囲外の薬局' }),
    // 建物として登録された施設は、中心点（center）で距離を測る。
    { type: 'way', center: { lat: origin.lat + 600 / 110940, lon: origin.lng }, tags: { amenity: 'hospital', name: '総合病院' } },
    north(400, { leisure: 'fitness_centre', name: 'エニタイムフィットネス', opening_hours: '24/7' }),
    north(100, { amenity: 'cafe', name: '対象外の店' }),
  ], origin);
  expect(lines[0]).toContain('「東京都墨田区錦糸一丁目」の中心から半径800m');
  expect(lines[1]).toBe('周辺のスーパー：500m以内に2件・800m以内に4件。近い順に まいばすけっと 約50m／マルエツ 約250m／ライフ 約600m（営業 Mo-Su 09:30-23:00）');
  expect(lines[2]).toBe('周辺のコンビニ：500m以内に1件・800m以内に1件。近い順に セブン-イレブン 約50m（24時間営業）');
  expect(lines[3]).toBe('周辺のドラッグストア・薬局：500m以内に1件・800m以内に1件。近い順に 名称不明 約300m');
  expect(lines[4]).toBe('周辺の病院・診療所：500m以内に0件・800m以内に1件。近い順に 総合病院 約600m');
  expect(lines[5]).toBe('周辺のジム：500m以内に1件・800m以内に1件。近い順に エニタイムフィットネス 約400m（24時間営業）');
  expect(summarize([], origin).slice(1)).toEqual([
    '周辺のスーパー：800m以内に見つからない', '周辺のコンビニ：800m以内に見つからない',
    '周辺のドラッグストア・薬局：800m以内に見つからない', '周辺の病院・診療所：800m以内に見つからない', '周辺のジム：800m以内に見つからない',
  ]);
});

it('画面の一覧は、種類ごとに近い順で、距離を50m単位に丸める', () => {
  const groups = groupPlaces(collectPlaces([
    north(620, { shop: 'supermarket', name: 'ライフ', opening_hours: 'Mo-Su 09:30-23:00' }),
    north(10, { shop: 'supermarket', name: 'まいばすけっと' }),
    north(20, { shop: 'convenience', name: 'セブン-イレブン', opening_hours: '24/7' }),
    north(900, { shop: 'convenience', name: '範囲外' }),
  ], origin));
  expect(groups[0].places.map((p) => [p.name, p.meters, p.hours])).toEqual([['まいばすけっと', 50, ''], ['ライフ', 600, '営業 Mo-Su 09:30-23:00']]);
  expect(groups[1].places.map((p) => [p.name, p.hours])).toEqual([['セブン-イレブン', '24時間営業']]);
  expect(groups[2].places).toEqual([]);
});

it('掲載文がふつう触れないもの（線路・幹線道路・歓楽街の店・墓地など）を、あるかどうかで1行にまとめる', () => {
  const way = (tags) => ({ type: 'way', center: { lat: origin.lat, lon: origin.lng }, tags });
  const line = summarizeConcerns([
    // 線路や道路は区間ごとに登録されているので、同じ名前は1つにまとめる。地下の区間は数えない。
    way({ railway: 'rail', name: 'JR総武本線' }), way({ railway: 'rail', name: 'JR総武本線' }),
    way({ railway: 'subway', name: '東京メトロ半蔵門線', tunnel: 'yes' }), way({ railway: 'rail', name: '地下の線路', tunnel: 'yes' }),
    way({ highway: 'trunk', name: '京葉道路', ref: '14' }), way({ highway: 'motorway', ref: '首都高速7号' }), way({ highway: 'residential', name: '生活道路' }),
    north(50, { amenity: 'bar', name: 'バー' }), north(80, { amenity: 'pub' }), north(90, { amenity: 'nightclub' }),
    north(100, { leisure: 'adult_gaming_centre', name: 'パチンコ店' }), north(120, { amenity: 'love_hotel' }),
    north(150, { shop: 'funeral_directors' }), way({ landuse: 'cemetery' }),
    // 買い物・通院の施設は、こちらには入れない。
    north(30, { shop: 'supermarket', name: 'まいばすけっと' }),
  ], origin);
  expect(line).toBe('周辺の気になりうる施設（地図データ）：「東京都墨田区錦糸一丁目」の中心から半径300m以内に、'
    + '鉄道の線路（地上）（JR総武本線）／幹線道路・高速道路（京葉道路・首都高速7号）／酒場・ナイトクラブ 3件／パチンコ店などの遊技場 1件／ラブホテル 1件／墓地・葬儀場・火葬場 2件。建物からの実際の距離は分からない');
  expect(summarizeConcerns([north(30, { shop: 'supermarket' })], origin)).toContain('半径300m以内に、線路・幹線道路・歓楽街の店・墓地・工場は見つからない');
});

it('住所検索は、市区町村が一致する結果だけを使う', async () => {
  const other = [{ geometry: { coordinates: [135.5, 34.7] }, properties: { title: '大阪府大阪市北区錦糸一丁目' } }];
  expect(await geocode('東京都墨田区錦糸1', async () => json([...other, ...gsi]))).toEqual(origin);
  expect(await geocode('東京都墨田区錦糸1', async () => json(other))).toBeNull();
  expect(await geocode('東京都墨田区錦糸1', async () => json([], 500))).toBeNull();
});

it('応答しないサーバーを飛ばして次を試し、同じ住所は調べ直さない', async () => {
  const fetcher = vi.fn(async (url) => {
    if (url.startsWith('https://msearch.gsi.go.jp/')) return json(gsi);
    if (url.includes('overpass-api.de')) throw new Error('timeout');
    return json({ elements: [north(100, { shop: 'convenience', name: 'ローソン' })] });
  });
  const nearby = nearbyLookup(fetcher);
  const first = await nearby('東京都墨田区錦糸1');
  expect(first.place).toBe(origin.title);
  expect(first.lines[2]).toContain('ローソン 約100m');
  // 画面の一覧用に、種類ごとの施設を座標つきで返す。
  expect(first.radius).toBe(800);
  expect(first.groups.map((g) => g.label)).toEqual(['スーパー', 'コンビニ', 'ドラッグストア・薬局', '病院・診療所', 'ジム']);
  expect(first.groups[1].places).toEqual([{ name: 'ローソン', meters: 100, hours: '', lat: origin.lat + 100 / 110940, lng: origin.lng }]);
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(await nearby('東京都墨田区錦糸1')).toBe(first);
  expect(fetcher).toHaveBeenCalledTimes(3);
  // 別の住所では、前に応答したサーバーから先に使う。
  await nearby('東京都墨田区錦糸2');
  expect(fetcher.mock.calls.at(-1)[0]).toContain('overpass.openstreetmap.fr');
  expect(fetcher).toHaveBeenCalledTimes(5);
});

it('どのサーバーも使えないときや、検索が時間切れのときは null を返す', async () => {
  const down = nearbyLookup(async (url) => (url.startsWith('https://msearch.gsi.go.jp/') ? json(gsi) : json({}, 504)));
  expect(await down('東京都墨田区錦糸1')).toBeNull();
  const partial = nearbyLookup(async (url) => (url.startsWith('https://msearch.gsi.go.jp/') ? json(gsi) : json({ elements: [], remark: 'runtime error: Query timed out' })));
  expect(await partial('東京都墨田区錦糸1')).toBeNull();
  const noAddress = nearbyLookup(async () => json([]));
  expect(await noAddress('どこにもない住所')).toBeNull();
});
