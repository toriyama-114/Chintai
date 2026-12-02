// 部屋のまわりの施設を、地図データから調べる。APIキーは要らない。
// - 住所 → 座標: 国土地理院の住所検索（町丁目までの住所なので、返るのは町丁目の中心）
// - 施設: OpenStreetMap の Overpass API（公開サーバーは混むことがあるので、応答したサーバーを次回も先に使う）
// PC のローカル版と、公開サイトのブラウザの両方から使う。ブラウザは自分で名乗るので、名乗りを付けるのは PC からのときだけ。
const headers = typeof document === 'undefined' ? { 'User-Agent': 'futaribeya-local' } : {};
const SERVERS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const NEAR = 500;
const FAR = 800;
const CATEGORIES = [
  { label: 'スーパー', match: (t) => t.shop === 'supermarket' },
  { label: 'コンビニ', match: (t) => t.shop === 'convenience' },
  { label: 'ドラッグストア・薬局', match: (t) => t.shop === 'chemist' || t.amenity === 'pharmacy' },
  { label: '病院・診療所', match: (t) => ['hospital', 'clinic', 'doctors'].includes(t.amenity) },
];
const DAY = 24 * 60 * 60 * 1000;

export async function geocode(address, fetcher = fetch) {
  const res = await fetcher('https://msearch.gsi.go.jp/address-search/AddressSearch?q=' + encodeURIComponent(address),
    { headers, signal: AbortSignal.timeout(8000) });
  if (!res.ok) return null;
  // あいまい検索なので、別の市区町村の同じ町名を拾わないよう、市区町村までが一致する結果だけを使う。
  const city = address.match(/^.*?[市区町村]/)?.[0];
  const hits = await res.json();
  const hit = Array.isArray(hits) && hits.find((h) => Array.isArray(h?.geometry?.coordinates) && (!city || String(h.properties?.title).includes(city)));
  if (!hit) return null;
  const [lng, lat] = hit.geometry.coordinates;
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng, title: String(hit.properties.title) } : null;
}

/** Overpass の結果を、種類ごとに「500m以内・800m以内の件数」と「近い3件」の行にまとめる。 */
export function summarize(elements, origin) {
  const places = [];
  for (const element of elements) {
    const tags = element.tags ?? {};
    const lat = element.lat ?? element.center?.lat;
    const lng = element.lon ?? element.center?.lon;
    const category = CATEGORIES.find((c) => c.match(tags));
    if (!category || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const meters = Math.hypot((lng - origin.lng) * Math.cos((origin.lat * Math.PI) / 180) * 111320, (lat - origin.lat) * 110940);
    if (meters > FAR) continue;
    const hours = typeof tags.opening_hours === 'string' ? tags.opening_hours.slice(0, 40) : '';
    places.push({ category, meters, name: tags.name || tags.brand || '名称不明', hours: hours === '24/7' ? '24時間営業' : hours && '営業 ' + hours });
  }
  places.sort((a, b) => a.meters - b.meters);
  return [
    `周辺施設（地図データ）：OpenStreetMapで「${origin.title}」の中心から半径${FAR}mを検索した結果。距離は直線で、建物の正確な位置とは数百mずれることがある。地図に未登録の店は含まれない`,
    ...CATEGORIES.map((category) => {
      const found = places.filter((place) => place.category === category);
      if (!found.length) return `周辺の${category.label}：${FAR}m以内に見つからない`;
      const nearest = found.slice(0, 3).map((place) =>
        `${place.name} 約${Math.max(50, Math.round(place.meters / 50) * 50)}m${place.hours ? `（${place.hours}）` : ''}`);
      return `周辺の${category.label}：${NEAR}m以内に${found.filter((place) => place.meters <= NEAR).length}件・${FAR}m以内に${found.length}件。近い順に ${nearest.join('／')}`;
    }),
  ];
}

export function nearbyLookup(fetcher = fetch) {
  const cache = new Map();
  let preferred = 0;

  async function search(origin) {
    const around = `(around:${FAR},${origin.lat},${origin.lng})`;
    const query = `[out:json][timeout:10];(nwr${around}[shop~"^(supermarket|convenience|chemist)$"];nwr${around}[amenity~"^(pharmacy|hospital|clinic|doctors)$"];);out center tags;`;
    for (let tried = 0; tried < SERVERS.length; tried++) {
      const index = (preferred + tried) % SERVERS.length;
      try {
        const res = await fetcher(SERVERS[index], {
          method: 'POST', signal: AbortSignal.timeout(10000),
          headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(query),
        });
        if (!res.ok) continue;
        const data = await res.json();
        // 時間切れのときは、200 のまま remark に理由が入り、結果が欠ける。
        if (!Array.isArray(data?.elements) || data.remark) continue;
        preferred = index;
        return data.elements;
      } catch { /* 次のサーバーを試す */ }
    }
    return null;
  }

  /** 住所のまわりの施設。調べられなかったときは null（評価そのものは止めない）。 */
  return async function nearby(address) {
    const cached = cache.get(address);
    if (cached && Date.now() - cached.at < DAY) return cached.value;
    try {
      const origin = await geocode(address, fetcher);
      const elements = origin && await search(origin);
      if (!elements) return null;
      const value = { place: origin.title, lines: summarize(elements, origin) };
      cache.set(address, { at: Date.now(), value });
      return value;
    } catch {
      return null;
    }
  };
}
