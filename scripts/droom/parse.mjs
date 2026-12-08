// D-ROOM（大和リビング）の一覧ページ・物件詳細ページの HTML から、必要な項目だけを取り出す。
// 一覧には敷金・礼金・階・設備が載っていないので、それらは詳細ページから読む。
import { normalizeLayout, parseMoney, text, toHalf } from '../suumo/parse.mjs';

const clean = (html) => toHalf(text(html.replace(/&emsp;/g, ' ')));

/** 「東西線「葛西」徒歩10分」「都営新宿線「篠崎」バス9分「前沼橋」停徒歩3分」→ { line, station, walk } */
export function parseDroomAccess(raw) {
  const s = clean(raw);
  const m = s.match(/^(.+?)「(.+?)」駅?\s*(.*)$/);
  if (!m) return null;
  const bus = m[3].match(/バス(\d+)分/);
  const walk = m[3].match(/徒歩(\d+)分/);
  if (!bus && !walk) return null;
  const minutes = (bus ? Number(bus[1]) : 0) + (walk ? Number(walk[1]) : 0);
  return bus ? { line: m[1].trim(), station: m[2], walk: minutes, bus: true } : { line: m[1].trim(), station: m[2], walk: minutes };
}

/** 「2024年 07月」→ 築年数（1 年未満は 0 = 新築扱い） */
export function ageFromBuilt(raw, now = new Date()) {
  const m = toHalf(raw).match(/(\d{4})年\s*(\d{1,2})月/);
  if (!m) return null;
  const months = (now.getFullYear() - Number(m[1])) * 12 + (now.getMonth() + 1 - Number(m[2]));
  return Math.max(0, Math.floor(months / 12));
}

/**
 * 「東京都 江戸川区東葛西２丁目 3-12」→「東京都江戸川区東葛西2」（SUUMO と同じ、町名＋丁目までの形にそろえる）。
 * 丁目の無い町の番地（「架空町1226−1」「架空町715」）は外して、町名だけにする（SUUMO もそう載せる）。
 * 丁目は 2 桁まで、番地は 3 桁以上の数字として見分ける。
 */
export function normalizeAddress(raw) {
  return toHalf(raw)
    .replace(/\s+/g, '')
    .replace(/(\d+)丁目.*$/, '$1')
    .replace(/(\D)(\d{1,2})[-‐－ー−―]\d.*$/, '$1$2')
    .replace(/(\D)\d{3,}(?:[-‐－ー−―].*)?$/, '$1');
}

const labeled = (block, label) => {
  const m = block.match(new RegExp(`<p class="result__label[^"]*">\\s*${label}\\s*</p>\\s*<p class="result__text">([\\s\\S]*?)</p>`));
  return m ? clean(m[1]) : '';
};

/** 一覧ページ → 部屋の配列（敷金・礼金などは含まない） */
export function parseDroomList(html, now = new Date()) {
  const rooms = [];
  const blocks = html.split('<div class="result__card">').slice(1);

  for (const block of blocks) {
    const name = clean((block.match(/<h3 class="result__subtitle[^"]*">([\s\S]*?)<\/h3>/) ?? [])[1] ?? '');
    const addressRaw = labeled(block, '所在地');
    const access = [...block.matchAll(/<p class="result__minute">([\s\S]*?)<\/p>/g)]
      .map((m) => parseDroomAccess(m[1]))
      .filter(Boolean)
      .sort((a, b) => Number(Boolean(a.bus)) - Number(Boolean(b.bus)) || a.walk - b.walk);
    const floors = Number((labeled(block, '階\\s*数').match(/地上(\d+)階/) ?? [])[1] ?? 0) || null;
    const image = (block.match(/<figure class="result__img"><img src="([^"]+)"/) ?? [])[1] ?? null;
    const fees = [...block.matchAll(/<dt>管理費<\/dt>\s*<dd>([^<]*)<\/dd>/g)].map((m) => parseMoney(m[1]));
    const rows = [...block.matchAll(/<tr class="room-list__tr room-list__tr--border">([\s\S]*?)<\/tr>/g)].map((m) => m[1]);

    rows.forEach((row, i) => {
      const roomId = (row.match(/name="room_id\[\]"[^>]*value="(\d+)"/) ?? [])[1];
      const url = (row.match(/<a href="(https:\/\/www\.droom-daiwaliving\.net\/[^"]+)"[^>]*>詳細を見る/) ?? [])[1];
      const cells = [...row.matchAll(/<td class="room-list__td">([\s\S]*?)<\/td>/g)].map((m) => m[1]);
      const rent = parseMoney(clean(cells[3] ?? ''));
      const layoutCell = clean(cells[4] ?? '');
      const layoutLabel = layoutCell.replace(/\(.*$/, '').trim();
      const area = parseFloat((layoutCell.match(/\(([\d.]+)m/) ?? [])[1] ?? '') || 0;
      if (!roomId || !url || !rent || !area || !access.length) return;

      rooms.push({
        id: `d${roomId}`,
        url,
        name,
        room: clean(cells[2] ?? '').replace(/号室$/, ''),
        address: normalizeAddress(addressRaw),
        access,
        age: ageFromBuilt(labeled(block, '築年月'), now),
        floors,
        rent,
        fee: fees[i] ?? 0,
        layout: normalizeLayout(layoutLabel),
        layoutLabel,
        area,
        moveIn: clean(cells[5] ?? '') || null,
        plan: (row.match(/<figure class="room-list__img[^"]*"><img src="([^"]+)"/) ?? [])[1] ?? null,
        image,
      });
    });
  }

  const head = html.indexOf('該当物件');
  const total = head < 0 ? null : clean(html.slice(head, head + 400)).match(/該当物件\s*([\d,]+)\s*室\s*\(\s*([\d,]+)\s*棟\s*\)/);
  return {
    rooms,
    buildings: blocks.length,
    totalRooms: total ? Number(total[1].replace(/,/g, '')) : 0,
    totalBuildings: total ? Number(total[2].replace(/,/g, '')) : 0,
  };
}

// 詳細ページの「設備」の語句 → アプリのこだわり条件 ID
const FEATURE_WORDS = [
  ['bt', /バス・?トイレ別/],
  ['wash', /洗濯機置場\(室内\)|室内洗濯/],
  ['sink', /洗面化粧台|独立洗面/],
  ['al', /オートロック/],
  ['reheat', /追焚|追い焚|追いだき/],
  ['ac', /エアコン/],
  ['pet', /ペット相談|ペット可/],
  ['corner', /角部屋|角住戸/],
  ['share', /ルームシェア/],
  ['music', /楽器相談|楽器可/],
  ['stove2', /2口コンロ|3口コンロ|コンロ2口|コンロ3口/],
  ['gas', /ガスコンロ/],
  ['ih', /IH/],
  ['sysk', /システムキッチン/],
  ['counter', /カウンターキッチン|対面キッチン|対面式キッチン/],
  ['washlet', /シャワートイレ|温水洗浄便座/],
  ['dryer', /浴室乾燥/],
  ['monitor', /インターホン\(カメラ付き\)|TVモニター|モニター付/],
  ['camera', /防犯カメラ/],
  ['floor', /フローリング/],
  ['wic', /ウォークインクロ/],
  ['heat', /床暖房/],
  ['balcony', /バルコニー|ベランダ/],
  ['net', /ネット使用料不要|インターネット無料/],
  ['citygas', /都市ガス/],
  ['box', /宅配BOX|宅配ボックス/],
  ['ev', /エレベーター/],
  ['bike', /自転車置場|駐輪場/],
];

/** 「なし」「2ヶ月」「1.5ヶ月」「100,000円」→ 円 */
function depositYen(value, rent) {
  const v = toHalf(value ?? '');
  const months = v.match(/([\d.]+)\s*[ヶケか]月/);
  if (months) return Math.round(parseFloat(months[1]) * rent);
  return parseMoney(v);
}

/** 詳細ページ → 一覧に無い項目。rent は「○ヶ月」を金額に直すために使う。 */
export function parseDroomDetail(html, rent) {
  const table = {};
  for (const cls of ['property', 'infomation']) {
    const re = new RegExp(`<div class="${cls}__head[^"]*">([\\s\\S]*?)</div>\\s*<div class="${cls}__data[^"]*">([\\s\\S]*?)</div>`, 'g');
    for (const m of html.matchAll(re)) {
      const key = clean(m[1]).replace(/\s+/g, '');
      // 同じ項目が概要と詳細の両方にあるときは、詳しいほう（後から出てくるほう）を使う
      table[key] = clean(m[2]);
    }
  }
  const blank = (v) => (!v || v === '-' || v === 'なし' ? null : v);

  const equipment = table['設備'] ?? '';
  const features = FEATURE_WORDS.filter(([, re]) => re.test(equipment)).map(([id]) => id);
  const direction = blank(table['向き']);
  if (direction && direction.includes('南')) features.push('south');
  if (blank(table['駐車場'])) features.push('park');
  const moveIn = blank(table['入居可能日']);
  if (moveIn && /即/.test(moveIn)) features.push('now');
  if (/ペット可|ペット相談/.test(table['ペット'] ?? '')) features.push('pet');

  const floor = Number(((table['建物階数'] ?? '').match(/(\d+)階部分/) ?? [])[1] ?? 0) || null;
  const form = table['形式'] ?? table['条件'] ?? '';
  const type = /マンション/.test(form) ? 'mansion' : /アパート|ハイツ|コーポ/.test(form) ? 'apartment' : /戸建|テラス|タウンハウス/.test(form) ? 'house' : 'apartment';

  const deposit = depositYen(table['敷金'], rent) + depositYen(table['保証金'], rent);
  return {
    deposit,
    keyMoney: depositYen(table['礼金'], rent),
    floor,
    type,
    structure: blank(table['構造']),
    direction,
    moveIn,
    features: [...new Set(features)],
  };
}
