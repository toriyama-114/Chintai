// いい部屋ネット（大東建託リーシング）の路線一覧・検索結果・物件詳細のページから、必要な項目だけを取り出す。
// どのページにも、表示に使うデータが JSON（<script id="__NEXT_DATA__">）で埋め込まれているので、HTML ではなくそれを読む。
// 検索結果には交通が 1 つしか出ず、設備・二人入居の可否・構造・向きも載っていないので、それらは詳細ページから読む。
import { normalizeAddress } from '../droom/parse.mjs';
import { normalizeLayout, parseFloor, toHalf } from '../suumo/parse.mjs';

/** ページに埋め込まれたデータ（pageProps）。無ければ例外（ページの作りが変わった、エラーページだった、など） */
export function pageProps(html) {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('ページに埋め込まれたデータがありません（ページの作りが変わった可能性があります）。');
  const props = JSON.parse(m[1])?.props?.pageProps;
  if (!props) throw new Error('ページに埋め込まれたデータを読み取れませんでした。');
  return props;
}

/** 路線の一覧（/tokyo/line/）→ 駅の一覧 [{ code, name, lineName }]。同じ駅は 1 件（駅コードは路線によらず 1 つ） */
export function parseEheyaStations(html) {
  const stations = new Map();
  for (const group of pageProps(html).prefecture?.lineGroups ?? []) {
    for (const line of group.lines ?? []) {
      for (const ls of line.lineStations ?? []) {
        const { code, name } = ls.station ?? {};
        if (code && name && !stations.has(code)) stations.set(code, { code: String(code), name: name.replace(/駅$/, ''), lineName: line.name });
      }
    }
  }
  return [...stations.values()];
}

/** 「東横線 中目黒駅 徒歩8分」「○○線 ○○駅 バス13分 ○○停 徒歩4分」→ { line, station, walk }（バス便は合計して bus: true） */
export function parseEheyaAccessText(raw) {
  const m = toHalf(raw ?? '').trim().match(/^(.+?)\s+(\S+?)駅\s+(.*)$/);
  if (!m) return null;
  const bus = m[3].match(/バス\s*(\d+)\s*分/);
  const walk = m[3].match(/徒歩\s*(\d+)\s*分/);
  if (!bus && !walk) return null;
  const minutes = (bus ? Number(bus[1]) : 0) + (walk ? Number(walk[1]) : 0);
  return bus ? { line: m[1], station: m[2], walk: minutes, bus: true } : { line: m[1], station: m[2], walk: minutes };
}

/** 「築39年」「築1年未満」「新築」→ 築年数（1 年未満は 0） */
function ageYears(raw) {
  const m = toHalf(raw ?? '').match(/築(\d+)年(未満)?/);
  return m && !m[2] ? Number(m[1]) : 0;
}

/** { unit: 'MONTH', number: 1.5 } や { unit: 'YEN', number: 50000 } → 円 */
function yen(money, rent) {
  if (!money || typeof money.number !== 'number') return 0;
  return money.unit === 'MONTH' ? Math.round(money.number * rent) : Math.round(money.number);
}

const TYPES = { MANSION: 'mansion', APARTMENT: 'apartment' };

/**
 * 検索結果のページ → { rooms, buildings, total, more }。
 * rooms には設備・構造・向き・二人入居の可否を含めない（詳細ページから読む）。total は該当する建物の数、more は次のページがあるか。
 */
export function parseEheyaList(html) {
  const result = pageProps(html).buildingSearchResult;
  if (!result?.pageInfo) throw new Error('検索結果を読み取れませんでした（ページの作りが変わった可能性があります）。');
  const rooms = [];
  for (const b of result.buildings ?? []) {
    const access = parseEheyaAccessText(b.mainTransportationText);
    const address = normalizeAddress(b.address ?? '');
    for (const r of b.properties ?? []) {
      const rent = r.price?.unit === 'YEN' ? r.price.number : 0;
      const layoutLabel = toHalf(r.housePlan ?? '');
      if (!r.propertyFullId || !rent || !r.roomArea || !access || !address || !layoutLabel) continue;
      rooms.push({
        id: `e${r.propertyFullId}`,
        url: `https://www.eheya.net/detail/${r.propertyFullId}/`,
        name: toHalf(r.buildingName || b.name || ''),
        room: r.roomNumber ? String(r.roomNumber).replace(/号室$/, '') : '',
        address,
        access: [access],
        age: ageYears(r.age ?? b.age),
        floors: b.story ?? r.story ?? null,
        floor: parseFloor(r.floor ?? ''),
        rent,
        fee: r.manageCost?.unit === 'YEN' ? r.manageCost.number : 0,
        deposit: yen(r.securityDeposit, rent),
        keyMoney: yen(r.keyMoney, rent),
        layout: normalizeLayout(layoutLabel),
        layoutLabel,
        area: r.roomArea,
        type: TYPES[r.buildingKind] ?? 'house',
        isNow: r.isMoveInStatusAvailable === true,
        plan: r.housePlanImage?.url ?? null,
        image: r.exteriorImage?.url ?? b.exteriorImage?.url ?? null,
      });
    }
  }
  const { offset = 0, limit = 0, totalCount = 0 } = result.pageInfo;
  return { rooms, buildings: (result.buildings ?? []).length, total: totalCount, more: offset + limit < totalCount };
}

// 設備の語句 → アプリのこだわり条件 ID（いい部屋ネット・ヘーベルメゾン・ピタットハウスの設備欄で共通に使う）
const FEATURE_WORDS = [
  ['bt', /バス・?トイレ別|(?:浴室|風呂)・?トイレ別/],
  ['wash', /室内洗濯機置場/],
  ['sink', /洗面所独立|独立洗面|洗髪洗面化粧台/],
  ['al', /オートロック/],
  ['reheat', /追い?焚|追いだき/],
  ['ac', /エアコン/],
  ['corner', /角部屋|角住戸/],
  ['stove2', /コンロ\(?[2-4]口|[2-4]口(?:ガス)?コンロ/],
  ['gas', /ガスコンロ/],
  ['ih', /IH/],
  ['sysk', /システムキッチン/],
  ['counter', /カウンターキッチン|対面(?:式)?キッチン/],
  ['washlet', /温水洗浄便座/],
  ['dryer', /浴室乾燥/],
  ['monitor', /TV付インターホン|TVモニタ|モニター?付(?:き)?(?:インターホン|ドアホン)|テレビドア(?:フォン|ホン)|TVドア(?:フォン|ホン)/],
  ['camera', /防犯カメラ/],
  ['floor', /フローリング/],
  ['wic', /ウォークイン\s*クロ/],
  ['heat', /床暖房/],
  ['balcony', /バルコニー|ベランダ/],
  ['net', /インターネット(?:使用料)?無料|ネット無料|無料インターネット|無料Wi-?Fi/i],
  ['citygas', /都市ガス/],
  ['box', /宅配ボックス|宅配BOX/],
  ['ev', /エレベーター/],
  ['bike', /駐輪場|自転車置場/],
  ['pet', /ペット(?:可|相談|共生)/],
  ['music', /楽器(?:可|相談)/],
  ['share', /ルームシェア(?:可|相談)/],
];

/** 設備欄の文 → 当てはまるこだわり条件 ID の配列 */
export function featuresFromText(text) {
  const t = toHalf(text ?? '');
  return FEATURE_WORDS.filter(([, re]) => re.test(t)).map(([id]) => id);
}

/** データの真偽値の項目 → こだわり条件 ID（設備の語句に出てこなくても「ある」と分かるもの） */
const FLAGS = { isSeparatedBathAndToilet: 'bt', isAutolock: 'al', isParking: 'park', isWashingMachinePlace: 'wash', isAirConditioner: 'ac', isFreeWashRoom: 'sink', isFreeInternet: 'net', isPet: 'pet', isMoveInStatusAvailable: 'now' };

const STRUCTURES = [
  [/GAUGE_STEEL_REINFORCED_CONCRETE/, '鉄骨鉄筋コンクリート'],
  [/REINFORCED_CONCRETE/, '鉄筋コンクリート'],
  [/PRECAST_CONCRETE/, 'プレコン'],
  [/LIGHT_GAUGE_STEEL/, '軽量鉄骨'],
  [/HEAVY_GAUGE_STEEL/, '重量鉄骨'],
  [/GAUGE_STEEL/, '鉄骨'],
  [/ALC/, 'ALC'],
  [/WOODEN/, '木造'],
  [/BLOCK/, 'ブロック'],
];

/** 「SOUTH_EAST」「SOUTHEAST」→「南東」。分からなければ null */
function direction(raw) {
  const out = [...String(raw ?? '').matchAll(/NORTH|SOUTH|EAST|WEST/g)].map((m) => ({ NORTH: '北', SOUTH: '南', EAST: '東', WEST: '西' })[m[0]]);
  return out.length ? out.join('') : null;
}

function toAccess(t) {
  const line = t.lineStation?.line?.name;
  const station = t.lineStation?.station?.name?.replace(/駅$/, '');
  if (!line || !station) return null;
  if (typeof t.walkingMinutesFromStation === 'number') return { line, station, walk: t.walkingMinutesFromStation };
  if (typeof t.busMinutesFromStation === 'number') return { line, station, walk: t.busMinutesFromStation + (t.walkingMinutesFromBusStop ?? 0), bus: true };
  return null;
}

/** 詳細ページ → 検索結果に無い項目。募集が終わっていてデータが無ければ null。 */
export function parseEheyaDetail(html) {
  const p = pageProps(html).property;
  if (!p?.propertyFullId) return null;
  const labels = toHalf((p.propertyFeatures ?? []).map((f) => f.label ?? '').join('、'));
  const features = new Set(featuresFromText(labels));
  for (const [flag, id] of Object.entries(FLAGS)) if (p[flag] === true) features.add(id);
  const dir = direction(p.windowDirection);
  if (dir?.includes('南')) features.add('south');
  return {
    access: (p.transportations ?? [])
      .map(toAccess)
      .filter(Boolean)
      .sort((a, b) => Number(Boolean(a.bus)) - Number(Boolean(b.bus)) || a.walk - b.walk),
    room: p.roomNumber ? String(p.roomNumber).replace(/号室$/, '') : '',
    floors: p.story ?? null,
    structure: (STRUCTURES.find(([re]) => re.test(p.buildingStructure ?? '')) ?? [])[1] ?? null,
    direction: dir,
    twoOk: /二人(?:入居)?不可|単身者?限定/.test(labels) ? false : /二人(?:入居)?(?:可|相談)/.test(labels) ? true : null,
    moveIn: p.availableDate || null,
    features: [...features],
  };
}
