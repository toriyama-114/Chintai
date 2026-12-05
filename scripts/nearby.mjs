// 部屋のまわりの施設を、地図データから調べる。APIキーは要らない。
// - 住所 → 座標: 国土地理院の住所検索（町丁目までの住所なので、返るのは町丁目の中心）
// - 施設: OpenStreetMap の Overpass API（公開サーバーは混むことがあるので、応答したサーバーを次回も先に使う）
// PC のローカル版と、公開サイトのブラウザの両方から使う。ブラウザは自分で名乗るので、名乗りを付けるのは PC からのときだけ。
const headers = typeof document === 'undefined' ? { 'User-Agent': 'futaribeya-local' } : {};
const SERVERS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
const NEAR = 500;
const FAR = 800;
const CATEGORIES = [
  { label: 'スーパー', match: (t) => t.shop === 'supermarket' },
  { label: 'コンビニ', match: (t) => t.shop === 'convenience' },
  { label: 'ドラッグストア・薬局', match: (t) => t.shop === 'chemist' || t.amenity === 'pharmacy' },
  { label: '病院・診療所', match: (t) => ['hospital', 'clinic', 'doctors'].includes(t.amenity) },
  { label: 'ジム', match: (t) => t.leisure === 'fitness_centre' },
];
// 募集の掲載文がふつう触れない、暮らしに響きうるもの。こちらは半径を狭くして、あるかどうかだけを調べる。
// （線路や道路は長いので、距離は出さない。調べる中心も建物ではなく町丁目の中心。）
const CLOSE = 300;
const CONCERNS = [
  { label: '鉄道の線路（地上）', named: true, match: (t) => /^(rail|light_rail|tram|monorail)$/.test(t.railway ?? '') && t.tunnel !== 'yes' },
  { label: '幹線道路・高速道路', named: true, match: (t) => /^(motorway|trunk|primary)$/.test(t.highway ?? '') && t.tunnel !== 'yes' },
  { label: '酒場・ナイトクラブ', match: (t) => /^(bar|pub|nightclub|stripclub)$/.test(t.amenity ?? '') },
  { label: 'パチンコ店などの遊技場', match: (t) => t.leisure === 'adult_gaming_centre' || /^(gambling|casino)$/.test(t.amenity ?? '') },
  { label: 'ラブホテル', match: (t) => t.amenity === 'love_hotel' },
  { label: '墓地・葬儀場・火葬場', match: (t) => t.landuse === 'cemetery' || /^(grave_yard|funeral_hall|crematorium)$/.test(t.amenity ?? '') || t.shop === 'funeral_directors' },
  { label: '工場・工業用地', match: (t) => t.landuse === 'industrial' || t.man_made === 'works' },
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

/** Overpass の結果から、買い物・通院の施設を半径800m以内で近い順に並べる（画面の一覧と AI への材料の両方で使う）。 */
export function collectPlaces(elements, origin) {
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
    places.push({ category, meters, lat, lng, name: tags.name || tags.brand || '名称不明', hours: hours === '24/7' ? '24時間営業' : hours && '営業 ' + hours });
  }
  return places.sort((a, b) => a.meters - b.meters);
}

/** 画面に出すための、種類ごとの施設の一覧。距離は 50m 単位に丸める。 */
export function groupPlaces(places) {
  return CATEGORIES.map((category) => ({
    label: category.label,
    places: places.filter((place) => place.category === category).map(({ name, meters, hours, lat, lng }) =>
      ({ name, meters: Math.max(50, Math.round(meters / 50) * 50), hours, lat, lng })),
  }));
}

/** Overpass の結果を、種類ごとに「500m以内・800m以内の件数」と「近い3件」の行にまとめる。 */
export function summarize(elements, origin) {
  const places = collectPlaces(elements, origin);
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

/** Overpass の結果から、掲載文がふつう触れないもの（線路・幹線道路・歓楽街の店・墓地・工場など）を 1 行にまとめる。 */
export function summarizeConcerns(elements, origin) {
  const found = CONCERNS.flatMap((category) => {
    const hits = elements.filter((element) => category.match(element.tags ?? {}));
    if (!hits.length) return [];
    // 線路と道路は細かい区間に分かれて登録されているので、件数ではなく名前で示す
    if (category.named) {
      const names = [...new Set(hits.map((hit) => hit.tags.name || hit.tags.ref).filter(Boolean))].slice(0, 3);
      return [`${category.label}${names.length ? `（${names.join('・')}）` : ''}`];
    }
    return [`${category.label} ${hits.length}件`];
  });
  const head = `周辺の気になりうる施設（地図データ）：「${origin.title}」の中心から半径${CLOSE}m以内に`;
  return found.length ? `${head}、${found.join('／')}。建物からの実際の距離は分からない`
    : `${head}、線路・幹線道路・歓楽街の店・墓地・工場は見つからない`;
}

export function nearbyLookup(fetcher = fetch) {
  const cache = new Map();
  let preferred = 0;

  async function search(origin) {
    const around = `(around:${FAR},${origin.lat},${origin.lng})`;
    const close = `(around:${CLOSE},${origin.lat},${origin.lng})`;
    const query = `[out:json][timeout:25];(nwr${around}[shop~"^(supermarket|convenience|chemist)$"];nwr${around}[amenity~"^(pharmacy|hospital|clinic|doctors)$"];nwr${around}[leisure=fitness_centre];`
      + `way${close}[railway~"^(rail|light_rail|tram|monorail)$"];way${close}[highway~"^(motorway|trunk|primary)$"];`
      + `nwr${close}[amenity~"^(bar|pub|nightclub|stripclub|gambling|casino|love_hotel|grave_yard|funeral_hall|crematorium)$"];`
      + `nwr${close}[leisure=adult_gaming_centre];nwr${close}[shop=funeral_directors];nwr${close}[landuse~"^(cemetery|industrial)$"];nwr${close}[man_made=works];`
      + ');out center tags;';
    for (let tried = 0; tried < SERVERS.length; tried++) {
      const index = (preferred + tried) % SERVERS.length;
      try {
        const res = await fetcher(SERVERS[index], {
          method: 'POST', signal: AbortSignal.timeout(25000),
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
      // groups は画面の一覧用。AI評価に渡すのは lines と concerns で、評価と一緒に保存するのは place だけ。
      const value = { place: origin.title, lines: summarize(elements, origin), concerns: summarizeConcerns(elements, origin),
        groups: groupPlaces(collectPlaces(elements, origin)), radius: FAR };
      cache.set(address, { at: Date.now(), value });
      return value;
    } catch {
      return null;
    }
  };
}
