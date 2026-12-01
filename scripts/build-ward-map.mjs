// 区ごとのマップ（src/data/ward-map.ts）を作り直す。ふだんは実行しない（年に 1 回、犯罪件数の統計が更新されたときだけ）。
//
//   node scripts/build-ward-map.mjs <tokyo.geojson> <認知件数.csv> "<統計の年の表記>"
//
// 元データ:
// - 区の境界: https://github.com/dataofjapan/land の tokyo.geojson（国土地理院「地球地図日本」をもとにしたデータ）
// - 犯罪件数: 警視庁「区市町村の町丁別、罪種別及び手口別認知件数」の年間の CSV（Shift_JIS）
//   https://www.keishicho.metro.tokyo.lg.jp/about_mpd/jokyo_tokei/jokyo/ninchikensu.html
//
// 境界は、スマホでも軽く描けるように点を間引き、SVG のパスにして埋め込む。
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [geoPath, csvPath, yearLabel] = process.argv.slice(2);
if (!geoPath || !csvPath || !yearLabel) {
  console.error('使い方: node scripts/build-ward-map.mjs <tokyo.geojson> <認知件数.csv> "<統計の年の表記>"');
  process.exit(1);
}
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../src/data/ward-map.ts');

/** 地図の横幅（SVG の座標）。1 単位がおよそ 35m */
const WIDTH = 1000;
/** これより細かい凹凸は省く（SVG の座標） */
const TOLERANCE = 1.6;
/** これより小さい飛び地・埋立地の小片は省く（SVG の座標での面積） */
const MIN_AREA = 60;

// ---- 境界 ----

const geo = JSON.parse(readFileSync(geoPath, 'utf8'));
const features = geo.features.filter((f) => /^131/.test(String(f.properties.code)));
const rings = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map((poly) => poly[0]);

let west = Infinity;
let east = -Infinity;
let south = Infinity;
let north = -Infinity;
for (const f of features) {
  for (const ring of rings(f.geometry)) {
    for (const [lon, lat] of ring) {
      west = Math.min(west, lon);
      east = Math.max(east, lon);
      south = Math.min(south, lat);
      north = Math.max(north, lat);
    }
  }
}
// 緯度によって経度 1 度の長さが違うので、中央の緯度で補正する
const squeeze = Math.cos((((south + north) / 2) * Math.PI) / 180);
const scale = WIDTH / ((east - west) * squeeze);
const project = ([lon, lat]) => [(lon - west) * squeeze * scale, (north - lat) * scale];
const HEIGHT = Math.ceil((north - south) * scale);

/** 点と線分の距離 */
function distance(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** 折れ線の点を間引く（Douglas-Peucker） */
function simplify(points) {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop();
    let far = -1;
    let max = TOLERANCE;
    for (let i = from + 1; i < to; i++) {
      const d = distance(points[i], points[from], points[to]);
      if (d > max) {
        max = d;
        far = i;
      }
    }
    if (far >= 0) {
      keep[far] = 1;
      stack.push([from, far], [far, to]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** 多角形の面積（符号付き）と重心 */
function measure(ring) {
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[i + 1];
    const cross = x0 * y1 - x1 * y0;
    area += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  return { area: Math.abs(area / 2), cx: cx / (3 * area), cy: cy / (3 * area) };
}

const byWard = new Map();
for (const f of features) {
  const name = f.properties.ward_ja;
  const list = byWard.get(name) ?? [];
  for (const ring of rings(f.geometry)) list.push(ring.map(project));
  byWard.set(name, list);
}

const shapes = [];
for (const [name, list] of byWard) {
  const parts = list
    .map((ring) => ({ ring, ...measure(ring) }))
    .filter((p) => p.area >= MIN_AREA)
    .sort((a, b) => b.area - a.area);
  const d = parts
    .map((p) => {
      const pts = simplify(p.ring).map(([x, y]) => `${Math.round(x)},${Math.round(y)}`);
      // 丸めて同じ点が続いたら 1 つにする
      const unique = pts.filter((pt, i) => i === 0 || pt !== pts[i - 1]);
      return `M${unique.join('L')}Z`;
    })
    .join('');
  // 名前は、いちばん大きい区画の重心に置く
  shapes.push({ name, d, x: Math.round(parts[0].cx), y: Math.round(parts[0].cy) });
}

// ---- 犯罪件数 ----

const csv = new TextDecoder('shift_jis').decode(readFileSync(csvPath)).split(/\r?\n/);
const header = csv[0].split(',');
const col = (name) => {
  const i = header.indexOf(name);
  if (i < 0) throw new Error(`CSV に「${name}」の列がありません`);
  return i;
};
const COLS = { total: col('総合計'), felony: col('凶悪犯計'), violent: col('粗暴犯計'), burglary: col('侵入窃盗計'), theft: col('非侵入窃盗計'), other: col('その他計') };
const crime = {};
for (const line of csv) {
  const cells = line.split(',');
  const m = cells[0]?.match(/^(.+区)計$/);
  if (!m || !byWard.has(m[1])) continue;
  crime[m[1]] = Object.fromEntries(Object.entries(COLS).map(([key, i]) => [key, Number(cells[i])]));
}
const missing = [...byWard.keys()].filter((name) => !crime[name]);
if (missing.length) throw new Error(`犯罪件数が見つからない区があります: ${missing.join(', ')}`);

// ---- 書き出し ----

const order = csv.map((l) => l.split(',')[0].replace(/計$/, '')).filter((name, i, all) => byWard.has(name) && all.indexOf(name) === i);
shapes.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));

const out = `// このファイルは scripts/build-ward-map.mjs が作ります。手で書き換えないでください。
//
// 出典:
// - 区の境界: dataofjapan/land の tokyo.geojson（国土地理院「地球地図日本」をもとにしたデータ）を簡略化
// - 犯罪件数: 警視庁「区市町村の町丁別、罪種別及び手口別認知件数」${yearLabel}（刑法犯の認知件数）

export interface WardShape {
  name: string;
  /** SVG のパス */
  d: string;
  /** 区名を置く位置 */
  x: number;
  y: number;
}

/** 刑法犯の認知件数（1 年間） */
export interface WardCrime {
  /** 総数 */
  total: number;
  /** 凶悪犯（強盗など） */
  felony: number;
  /** 粗暴犯（暴行・傷害など） */
  violent: number;
  /** 侵入窃盗（空き巣など） */
  burglary: number;
  /** 非侵入窃盗（自転車盗・万引きなど） */
  theft: number;
  /** その他（詐欺など） */
  other: number;
}

export const WARD_MAP_SIZE = { width: ${WIDTH}, height: ${HEIGHT} };

export const CRIME_YEAR = ${JSON.stringify(yearLabel)};

export const WARD_SHAPES: WardShape[] = [
${shapes.map((s) => `  ${JSON.stringify(s)},`).join('\n')}
];

export const WARD_CRIME: Record<string, WardCrime> = {
${shapes.map((s) => `  ${s.name}: ${JSON.stringify(crime[s.name])},`).join('\n')}
};
`;
writeFileSync(OUT, out);
console.log(`${shapes.length} 区 / ${WIDTH}×${HEIGHT} / ${Math.round(out.length / 1024)} KB → src/data/ward-map.ts`);
