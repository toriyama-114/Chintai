// 駅の位置（src/data/station-coords.ts）を作り直す。ふだんは実行しない（src/data/stations.ts に駅を足したときだけ）。
//
//   node --experimental-strip-types scripts/build-station-coords.mjs
//
// 元データ: OpenStreetMap（Overpass API）の駅（railway=station / public_transport=station）。© OpenStreetMap contributors（ODbL）
// 同じ駅でも事業者ごとに別の点があるので、近くにまとまった点の平均を駅の位置にする。
// 同じ名前の駅が離れた場所にもあるときは、同じ路線の隣の駅にいちばん近いものを選ぶ。
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_STATIONS, LINES } from '../src/data/stations.ts';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../src/data/station-coords.ts');
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.openstreetmap.fr/api/interpreter'];
/** 路線データの範囲（川口・和光市から横浜・西船橋まで） */
const BBOX = '35.40,139.30,35.90,140.05';
/** これより離れた点は、別の場所にある同じ名前の駅とみなす（m） */
const CLUSTER_M = 1200;

/** 駅名の表記ゆれをそろえる（src/data/stations.ts の stationKey と同じ考え方に、かっこ書きの除去を足したもの） */
const key = (name) =>
  name
    .replace(/[〈（(［\[].*?[〉）)］\]]/g, '')
    .replace(/駅$/, '')
    .replace(/\s+/g, '')
    .replace(/[ヶケが]/g, 'ケ')
    .replace(/[ノの之]/g, 'ノ')
    .replace(/ッ/g, 'ツ');

const meters = (a, b) => Math.hypot((a[1] - b[1]) * Math.cos((a[0] * Math.PI) / 180) * 111320, (a[0] - b[0]) * 110940);

async function overpass() {
  const query = `[out:json][timeout:120];(node[railway=station](${BBOX});node[public_transport=station](${BBOX});node[railway=halt](${BBOX}););out;`;
  for (const url of SERVERS) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'User-Agent': 'futaribeya-local', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(query),
        signal: AbortSignal.timeout(180000),
      });
      if (!res.ok) continue;
      const data = await res.json();
      if (Array.isArray(data.elements) && !data.remark) return data.elements;
    } catch {
      // 次のサーバーを試す
    }
  }
  throw new Error('Overpass に接続できませんでした');
}

const elements = await overpass();
const wanted = new Map(ALL_STATIONS.map((s) => [key(s), s]));
/** 駅名 → 候補の点 */
const points = new Map();
for (const e of elements) {
  const names = [e.tags?.name, e.tags?.['name:ja']].filter(Boolean);
  const hit = names.map((n) => wanted.get(key(n))).find(Boolean);
  if (!hit) continue;
  const list = points.get(hit) ?? [];
  list.push([e.lat, e.lon]);
  points.set(hit, list);
}

/** 近い点どうしをまとめる */
function clusters(list) {
  const groups = [];
  for (const p of list) {
    const g = groups.find((g) => meters(g[0], p) < CLUSTER_M);
    if (g) g.push(p);
    else groups.push([p]);
  }
  return groups.map((g) => [g.reduce((s, p) => s + p[0], 0) / g.length, g.reduce((s, p) => s + p[1], 0) / g.length]);
}

const neighbors = new Map(ALL_STATIONS.map((s) => [s, new Set()]));
for (const l of LINES) {
  l.stations.forEach((s, i) => {
    if (i > 0) neighbors.get(s).add(l.stations[i - 1]);
    if (i < l.stations.length - 1) neighbors.get(s).add(l.stations[i + 1]);
  });
}

const coords = new Map();
const ambiguous = new Map();
for (const [station, list] of points) {
  const c = clusters(list);
  if (c.length === 1) coords.set(station, c[0]);
  else ambiguous.set(station, c);
}
// 名前の重なる駅は、位置の決まった隣の駅にいちばん近い候補にする（決まるまで何回か回す）
for (let round = 0; round < 5 && ambiguous.size; round++) {
  for (const [station, c] of ambiguous) {
    const known = [...neighbors.get(station)].map((n) => coords.get(n)).filter(Boolean);
    if (!known.length) continue;
    const best = c.reduce((a, b) => (Math.min(...known.map((k) => meters(a, k))) <= Math.min(...known.map((k) => meters(b, k))) ? a : b));
    coords.set(station, best);
    ambiguous.delete(station);
  }
}

const missing = ALL_STATIONS.filter((s) => !coords.has(s));
// 隣の駅から遠すぎるものは、取り違えの疑いがあるので知らせる
const suspicious = ALL_STATIONS.filter((s) => {
  const here = coords.get(s);
  const near = [...neighbors.get(s)].map((n) => coords.get(n)).filter(Boolean);
  return here && near.length && Math.min(...near.map((k) => meters(here, k))) > 6000;
});

const rows = ALL_STATIONS.filter((s) => coords.has(s)).map((s) => {
  const [lat, lng] = coords.get(s);
  return `  '${s}': [${lat.toFixed(5)}, ${lng.toFixed(5)}],`;
});
writeFileSync(
  OUT,
  `// このファイルは scripts/build-station-coords.mjs が作ります。手で書き換えないでください。
//
// 出典: OpenStreetMap（Overpass API で取った駅の位置。事業者ごとの点の平均）© OpenStreetMap contributors（ODbL）
// 経路を地図に描くためだけに使う。駅と駅のあいだは直線で結ぶ（線路の形はたどらない）。

/** 駅名（src/data/stations.ts の表記）→ [緯度, 経度] */
export const STATION_COORDS: Record<string, [number, number]> = {
${rows.join('\n')}
};
`,
);
console.log(`${rows.length}/${ALL_STATIONS.length} 駅の位置を書き出しました: ${OUT}`);
if (missing.length) console.log('見つからなかった駅:', missing.join(' '));
if (suspicious.length) console.log('隣の駅から 6km 以上離れている駅（確認してください）:', suspicious.join(' '));
