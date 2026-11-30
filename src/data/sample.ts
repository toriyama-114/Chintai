// テスト用の物件データ。アプリでは使わない（アプリが表示するのは、取得した実データだけ）。
//
// 実在の路線・駅とエリアの相場感から、決定的に（毎回同じ結果で）物件を作る。実在する物件ではない。
// テストでは src/test-setup.ts がこれを「いまの物件データ」として入れる。
import { buildDataset, type Dataset } from './dataset';
import { FEATURE_LABEL, type Access, type BuildingType, type Layout, type Property, type Structure } from './properties';
import { ALL_STATIONS, STATION_LINES, STATION_WARD, WARD_BY_NAME } from './stations';


function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function weighted<T>(r: () => number, table: [T, number][]): T {
  let total = 0;
  for (const [, w] of table) total += w;
  let x = r() * total;
  for (const [v, w] of table) {
    x -= w;
    if (x < 0) return v;
  }
  return table[table.length - 1][0];
}

const LAYOUT_WEIGHTS: [Layout, number][] = [
  ['1R', 5], ['1K', 11], ['1DK', 10], ['1LDK', 25], ['2K', 4], ['2DK', 12],
  ['2LDK', 19], ['3K', 1], ['3DK', 4], ['3LDK', 7], ['4LDK', 2],
];

const AREA_RANGE: Record<Layout, [number, number]> = {
  '1R': [16, 26], '1K': [20, 30], '1DK': [26, 38], '1LDK': [32, 52], '2K': [30, 42], '2DK': [38, 52],
  '2LDK': [48, 72], '3K': [45, 58], '3DK': [52, 68], '3LDK': [62, 90], '4LDK': [80, 112],
};

const DIRECTIONS: [string, number][] = [
  ['南', 30], ['南東', 15], ['南西', 15], ['東', 15], ['西', 10], ['北', 5], ['北東', 5], ['北西', 5],
];

const NAME_MANSION = ['レジデンス', 'パレス', 'グラン', 'ヴィラ', 'カーサ', 'テラス', 'ルミエール', 'アーバン', 'リヴェール', 'サニーコート', 'フォレスト', 'ブリーズ'];
const NAME_APARTMENT = ['コーポ', 'ハイツ', 'メゾン', 'フラット', 'ハイム', 'ソレイユ'];
const NAME_SUFFIX = ['', '', '', 'Ⅱ', '東', '南', 'ガーデン', 'プレイス', 'ヒルズ', 'アネックス'];

export function generateSample(): Property[] {
  const r = rng(20261130);
  const chance = (p: number) => r() < p;
  const out: Property[] = [];

  for (const station of ALL_STATIONS) {
    const ward = WARD_BY_NAME.get(STATION_WARD.get(station) ?? '');
    const lines = STATION_LINES.get(station);
    if (!ward || !lines) continue;

    const count = 4 + Math.floor(r() * 4);
    for (let k = 0; k < count; k++) {
      const layout = weighted(r, LAYOUT_WEIGHTS);
      const [amin, amax] = AREA_RANGE[layout];
      const area = Math.round((amin + r() * (amax - amin)) * 10) / 10;

      let type: BuildingType = chance(0.3) ? 'apartment' : 'mansion';
      if (area >= 55 && chance(0.08)) type = 'house';

      const structure: Structure =
        type === 'mansion'
          ? weighted<Structure>(r, [['RC', 70], ['SRC', 12], ['鉄骨', 18]])
          : type === 'apartment'
            ? weighted<Structure>(r, [['木造', 60], ['軽量鉄骨', 40]])
            : '木造';

      const floors = type === 'mansion' ? 3 + Math.floor(r() ** 1.8 * 13) : type === 'apartment' ? (chance(0.3) ? 3 : 2) : 2;
      const floor = type === 'house' ? 1 : 1 + Math.floor(r() * floors);
      const age = chance(0.05) ? 0 : 1 + Math.floor(r() ** 1.4 * 42);
      const walk = 1 + Math.floor(r() ** 1.3 * 19);
      const direction = weighted(r, DIRECTIONS);

      // 賃料: エリアの基準額 × 面積・築年数・駅徒歩・建物種別による補正
      const ageFactor = Math.max(0.68, 1.12 - 0.012 * age);
      const walkFactor = 1.056 - 0.008 * walk;
      const typeFactor = type === 'apartment' ? 0.85 : type === 'house' ? 0.94 : 1;
      const floorFactor = 1 + 0.004 * Math.min(floor, 12);
      const noise = 0.93 + r() * 0.14;
      const rentMan = ward.base * (area / 40) ** 0.82 * ageFactor * walkFactor * typeFactor * floorFactor * noise;
      const rent = Math.max(45000, Math.round((rentMan * 10000) / 1000) * 1000);

      const fee =
        type === 'house' || chance(0.06)
          ? 0
          : type === 'mansion'
            ? Math.round((4000 + area * 110 + r() * 4000) / 1000) * 1000
            : Math.round((2000 + r() * 3500) / 500) * 500;

      const deposit = rent * weighted(r, [[0, 25], [1, 60], [2, 15]]);
      const keyMoney = rent * weighted(r, [[0, 30], [1, 55], [2, 15]]);

      const multiRoom = Number(layout[0]) >= 2 || layout.endsWith('LDK');
      const twoOk = area >= 30 ? chance(multiRoom ? 0.9 : 0.75) : area >= 25 ? chance(0.4) : chance(0.06);

      const f = new Set<string>();
      const add = (id: string, p: number) => {
        if (chance(p)) f.add(id);
      };
      const modern = age < 25;
      const hasAutoLock = type === 'mansion' ? chance(modern ? 0.78 : 0.2) : chance(modern ? 0.12 : 0.02);
      if (hasAutoLock) f.add('al');

      add('bt', modern || area > 30 ? 0.93 : 0.5);
      add('wash', 0.93);
      add('ac', 0.95);
      add('sink', area >= 30 ? 0.78 : 0.2);
      add('reheat', area >= 35 && modern ? 0.72 : 0.15);
      add('pet', type === 'house' ? 0.45 : 0.14);
      add('park', type === 'house' ? 0.6 : ward.group === '東京23区' ? 0.1 : 0.25);
      add('corner', type === 'house' ? 0 : 0.35);
      add('share', multiRoom ? 0.14 : 0.03);
      add('music', 0.06);
      if (chance(0.62)) f.add('gas');
      else if (chance(0.7)) f.add('ih');
      add('stove2', area >= 30 ? 0.82 : 0.25);
      add('sysk', age < 20 ? 0.72 : 0.25);
      add('counter', layout.endsWith('LDK') ? 0.45 : 0.05);
      add('washlet', modern ? 0.85 : 0.45);
      add('dryer', type === 'mansion' && age < 18 ? 0.68 : 0.08);
      add('monitor', modern ? 0.88 : 0.35);
      add('camera', hasAutoLock ? 0.6 : 0.1);
      add('floor', 0.93);
      add('wic', area >= 40 ? 0.36 : 0.06);
      add('heat', age < 15 && rent >= 180000 ? 0.4 : 0.03);
      add('balcony', 0.86);
      add('net', 0.22);
      add('citygas', 0.82);
      add('box', type === 'mansion' && age < 20 ? 0.74 : 0.1);
      add('bike', type === 'house' ? 0.3 : 0.7);
      if (floors >= 5 || (floors === 4 && chance(0.5))) f.add('ev');

      // 物件の状態から決まる条件
      if (floor >= 2) f.add('f2');
      if (type !== 'house' && floor === floors && floors >= 2) f.add('top');
      if (direction.includes('南')) f.add('south');
      if (chance(0.55)) f.add('now');
      if (deposit === 0) f.add('nodep');
      if (keyMoney === 0) f.add('nokey');

      const primary = lines[Math.floor(r() * lines.length)];
      const access: Access[] = [{ line: primary.short, station, walk }];
      if (chance(0.38)) {
        // 同じ路線の隣駅も徒歩圏内とする
        const i = primary.stations.indexOf(station);
        const j = i + (chance(0.5) ? 1 : -1);
        const neighbor = primary.stations[j];
        const walk2 = walk + 4 + Math.floor(r() * 8);
        if (neighbor && neighbor !== station && walk2 <= 25) access.push({ line: primary.short, station: neighbor, walk: walk2 });
      }

      const brand = type === 'apartment' ? NAME_APARTMENT : NAME_MANSION;
      const name =
        type === 'house'
          ? `${station}戸建`
          : `${brand[Math.floor(r() * brand.length)]}${station}${NAME_SUFFIX[Math.floor(r() * NAME_SUFFIX.length)]}`;

      out.push({
        id: `r${out.length.toString(36)}`,
        source: 'suumo',
        name,
        room: type === 'house' ? '' : `${floor}0${1 + Math.floor(r() * 6)}`,
        ward: ward.name,
        address: `${ward.pref}${ward.name}`,
        access,
        rent,
        fee,
        deposit,
        keyMoney,
        layout,
        layoutLabel: layout === '1R' ? 'ワンルーム' : layout,
        area,
        age,
        type,
        structure,
        floor,
        floors,
        direction,
        twoOk,
        features: [...f],
        daysAgo: Math.floor(r() ** 2 * 40),
        score: r(),
      });
    }
  }
  return out;
}

/** テスト用の物件データ一式。すべてのこだわり条件で絞り込める状態にする。 */
export function sampleDataset(): Dataset {
  const scanned = Object.fromEntries([...FEATURE_LABEL.keys()].map((id) => [id, '2026-11-30T00:00:00.000Z']));
  return buildDataset(generateSample(), null, {
    areas: [],
    conditions: { rentMin: null, rentMax: null, inclFee: false, layouts: [], walkMax: null, areaMin: null, areaMax: null, ageMax: null, types: [], features: [] },
    scanned,
    scanPending: false,
  });
}
