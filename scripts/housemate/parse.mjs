// ハウスメイト（ハウスメイトナビ）の路線一覧・駅一覧・検索結果・物件詳細の HTML から、必要な項目だけを取り出す。
// 検索結果には交通が 1 つしか出ず、建物の種類・設備・二人入居の可否も載っていないので、それらは詳細ページから読む。
import { ageFromBuilt, normalizeAddress } from '../droom/parse.mjs';
import { normalizeLayout, parseFloor, parseMoney, text, toHalf } from '../suumo/parse.mjs';

const clean = (html) => toHalf(text(html ?? ''));

/** 路線の一覧（/list/railway/13）→ [{ code, name }] */
export function parseHousemateLines(html) {
  const lines = new Map();
  for (const m of html.matchAll(/<a href="[^"]*\/list\/station\/\d+\/(\d+)\/?"[^>]*>([\s\S]*?)<\/a>/g)) {
    const name = clean(m[2]).replace(/\s*\(\d+\)\s*$/, '');
    if (name && !lines.has(m[1])) lines.set(m[1], { code: m[1], name });
  }
  return [...lines.values()];
}

/** 路線の駅の一覧（/list/station/13/<路線コード>/）→ [{ line, code, name }]。name は「駅」を付けない駅名 */
export function parseHousemateStations(html) {
  const stations = [];
  for (const m of html.matchAll(/railway_line_cd=(\d+)&amp;station_cd=(\d+)[^"]*"[^>]*>\s*<span>([\s\S]*?)<\/span>/g)) {
    const name = clean(m[3]).replace(/\s*\(\d+\)\s*$/, '').replace(/駅$/, '');
    if (name) stations.push({ line: m[1], code: m[2], name });
  }
  return stations;
}

/** 「徒歩6分」「バス10分 ○○停 徒歩3分」→ 駅までの分数（バス便は合計して bus: true） */
function minutes(tail) {
  const bus = tail.match(/バス\s*(\d+)\s*分/);
  const walk = tail.match(/徒歩\s*(\d+)\s*分/);
  if (!bus && !walk) return null;
  const total = (bus ? Number(bus[1]) : 0) + (walk ? Number(walk[1]) : 0);
  return bus ? { walk: total, bus: true } : { walk: total };
}

const toAccess = (line, station, tail) => {
  const time = minutes(tail);
  const name = station.replace(/駅$/, '');
  return time && line && name ? { line, station: name, ...time } : null;
};

const nearestFirst = (list) => list.filter(Boolean).sort((a, b) => Number(Boolean(a.bus)) - Number(Boolean(b.bus)) || a.walk - b.walk);

/** 検索結果の「交通」の欄（<span class="normal">路線</span> 駅 徒歩N分）→ { line, station, walk } */
export function parseHousemateListAccess(cell) {
  const m = (cell ?? '').match(/<span class="normal">([\s\S]*?)<\/span>([\s\S]*)$/);
  if (!m) return null;
  const rest = clean(m[2]).match(/^(\S+)\s+(.*)$/);
  return rest ? toAccess(clean(m[1]), rest[1], rest[2]) : null;
}

/** 建物の欄の「見出し → 値」（所在地・交通・築年月／建物階数 など）。値は HTML のまま */
function labeled(block) {
  const out = {};
  for (const m of block.matchAll(/<th class="level01">([\s\S]*?)<\/th>\s*<td>([\s\S]*?)<\/td>/g)) out[clean(m[1]).replace(/\s+/g, '')] = m[2];
  return out;
}

/** 「20.6 万円 (+15,000円)」「8万円 (管理費なし)」→ { rent, fee }（円） */
function rentAndFee(cell) {
  const s = clean(cell);
  const [main, extra = ''] = s.split('(');
  const fee = extra.replace(/,/g, '').match(/(\d+)\s*円/);
  return { rent: parseMoney(main), fee: fee ? Number(fee[1]) : parseMoney(extra) };
}

/**
 * 検索結果のページ → { rooms, buildings, total, more }。
 * rooms には敷金・礼金・建物の種類・設備を含めない（詳細ページから読む）。more は「次へ」のリンクがあるか。
 */
export function parseHousemateList(html, now = new Date()) {
  const rooms = [];
  const blocks = html.split('<div class="individualArea"').slice(1);

  for (const block of blocks) {
    const name = clean((block.match(/<span class="titleInner">([\s\S]*?)<\/span>/) ?? [])[1]);
    const info = labeled(block);
    const access = parseHousemateListAccess(info['交通']);
    const built = clean(info['築年月/建物階数']);
    const floors = Number((built.match(/地上(\d+)階/) ?? [])[1] ?? 0) || null;
    const image = (block.match(/<span class="imgWrap04"><img src="([^"]+)"/) ?? [])[1] ?? null;

    for (const row of block.matchAll(/<tr>\s*<td class="checkIc[\s\S]*?<\/tr>/g)) {
      const roomCd = (row[0].match(/name="room_cd"[^>]*value="(\d+)"/) ?? [])[1];
      const cells = [...row[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
      const { rent, fee } = rentAndFee(cells[2]);
      const layoutLabel = clean(cells[4]);
      const area = parseFloat((clean(cells[5]).match(/([\d.]+)\s*m/) ?? [])[1] ?? '') || 0;
      if (!roomCd || !rent || !area || !access) continue;
      const icons = [...(cells[7] ?? '').matchAll(/alt="([^"]*)"/g)].map((m) => m[1]);

      rooms.push({
        id: `h${roomCd}`,
        url: `https://www.housemate-navi.jp/detail/room/${roomCd}`,
        name,
        address: normalizeAddress(clean(info['所在地'])).replace(/(\D)(\d+)番.*$/, '$1$2'),
        access: [access],
        age: ageFromBuilt(built, now),
        floors,
        floor: parseFloor(clean(cells[1])),
        rent,
        fee,
        layout: normalizeLayout(layoutLabel),
        layoutLabel,
        area,
        isNow: icons.includes('即入居可'),
        image,
      });
    }
  }

  const total = html.match(/<p class="resultTxt">\s*<span>\s*<em>([\d,]+)<\/em>/);
  const next = html.match(/<li class="next">\s*<a href="([^"]*)"/);
  return {
    rooms,
    buildings: blocks.length,
    total: total ? Number(total[1].replace(/,/g, '')) : 0,
    /** 次のページへのリンク（「次へ」）があるか */
    more: Boolean(next),
    /** 「次へ」のリンクが指している、次のページの始まり（何件目からか）。リンクが無い・読み取れなければ null */
    nextStart: Number((next?.[1].match(/[?&;]start=(\d+)/) ?? [])[1] ?? 0) || null,
  };
}

// 詳細ページの「設備」の語句 → アプリのこだわり条件 ID（全角の英数字は半角にしてから照合する）
const FEATURE_WORDS = [
  ['bt', /BT別|バス・?トイレ別/],
  ['wash', /室内洗濯機置場|洗濯機置場\(室内\)/],
  ['sink', /洗面所独立|独立洗面|洗面化粧台/],
  ['al', /オートロック/],
  ['reheat', /追焚|追い焚|追いだき/],
  ['ac', /エアコン/],
  ['corner', /角部屋|角住戸/],
  ['stove2', /コンロ[二三四2-4]口|[二三四2-4]口(?:ガス)?コンロ|IH[二三四2-4]口|[二三四2-4]口IH/],
  ['gas', /ガスコンロ/],
  ['ih', /IH/],
  ['sysk', /システムK|システムキッチン/],
  ['counter', /カウンターK|カウンターキッチン|対面K|対面キッチン|対面式キッチン/],
  ['washlet', /温水洗浄便座|シャワートイレ/],
  ['dryer', /浴室乾燥/],
  ['monitor', /TVモニタ|モニター?付(?:ドアホン|インターホン)/],
  ['camera', /防犯カメラ/],
  ['floor', /フローリング/],
  ['wic', /ウォークインクロ/],
  ['heat', /床暖房/],
  ['balcony', /バルコニー|ベランダ/],
  ['net', /インターネット無料|ネット使用料不要/],
  ['citygas', /都市ガス/],
  ['box', /宅配ボックス|宅配BOX/],
  ['ev', /エレベーター/],
  ['bike', /駐輪場|自転車置場/],
];

/** 「無」「1.5ヶ月」「17.475万円」→ 円。「ペット飼育時、1ヶ月」のように条件付きのものは 0（ふつうの入居ではかからない） */
function depositYen(value, rent) {
  const v = toHalf(value ?? '');
  if (/ペット/.test(v)) return 0;
  const months = v.match(/([\d.]+)\s*[ヶケか]月/);
  if (months) return Math.round(parseFloat(months[1]) * rent);
  return parseMoney(v);
}

/**
 * 詳細ページの表 → 「見出し → 値」。
 * 上の概要は見出しの行と値の行が交互に並び、下の物件情報は 1 行に見出しと値が並ぶので、両方の形を読む。
 */
function detailTable(html) {
  const table = {};
  let heads = null;
  for (const tr of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...tr[1].matchAll(/<(th|td)[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => ({ head: m[1] === 'th', html: m[2] }));
    const key = (c) => clean(c.html).replace(/\s+/g, '');
    if (cells.length && cells.every((c) => c.head)) {
      heads = cells.map(key);
    } else if (heads && cells.length === heads.length && cells.every((c) => !c.head)) {
      heads.forEach((h, i) => (table[h] ??= cells[i].html));
      heads = null;
    } else {
      heads = null;
      for (let i = 0; i + 1 < cells.length; i++) if (cells[i].head && !cells[i + 1].head) table[key(cells[i])] ??= cells[i + 1].html;
    }
  }
  return table;
}

/** 詳細ページ → 検索結果に無い項目。rent は「○ヶ月」を金額に直すために使う。 */
export function parseHousemateDetail(html, rent) {
  // 問い合わせフォームの表は読まない
  const end = html.indexOf('id="anccontact"', html.indexOf('id="individualArea"'));
  const body = html.slice(Math.max(0, html.indexOf('id="individualArea"')), end < 0 ? undefined : end);
  const table = detailTable(body);
  const value = (key) => clean(table[key]);
  const blank = (v) => (!v || v === '-' || v === '無' || v === 'なし' ? null : v);

  const access = nearestFirst(
    [...(table['交通'] ?? '').matchAll(/<p class="route">([\s\S]*?)<span class="highlight01">([\s\S]*?)<\/span>([\s\S]*?)<\/p>/g)].map((m) =>
      toAccess(clean(m[1]), clean(m[2]), clean(m[3])),
    ),
  );

  const equipment = value('設備');
  const features = FEATURE_WORDS.filter(([, re]) => re.test(equipment)).map(([id]) => id);
  const direction = blank(value('方位'));
  if (direction?.includes('南')) features.push('south');
  if (/^有/.test(value('駐車場'))) features.push('park');
  const moveIn = blank(value('引き渡し'));
  if (moveIn && /即/.test(moveIn)) features.push('now');
  const terms = value('入居条件');
  if (/ペット(?:可|相談)/.test(terms)) features.push('pet');
  if (/楽器(?:可|相談)/.test(terms)) features.push('music');
  if (/ルームシェア(?:可|相談)/.test(terms)) features.push('share');
  const twoOk = /(?:2人|二人)(?:入居)?不可|単身者?限定/.test(terms) ? false : /(?:2人|二人)(?:入居)?(?:可|相談)/.test(terms) ? true : null;

  const form = value('物件種別');
  const type = /マンション/.test(form) ? 'mansion' : /戸建|テラス|タウン/.test(form) ? 'house' : 'apartment';
  const [depositRaw = '', keyRaw = ''] = value('敷金/礼金').split('/');
  const [guaranteeRaw = ''] = value('保証金/敷引').split('/');
  const [floorRaw = '', floorsRaw = ''] = value('所在階/階数').split('/');
  const slides = [...body.matchAll(/class="mainSlidePhoto"[^>]*>\s*<img src="([^"]+)"/g)].map((m) => m[1]);

  return {
    /** 見出し（「建物名 部屋番号」） */
    title: clean((body.match(/<span class="titleInner">([\s\S]*?)<\/span>/) ?? [])[1]),
    access,
    type,
    deposit: depositYen(depositRaw, rent) + depositYen(guaranteeRaw, rent),
    keyMoney: depositYen(keyRaw, rent),
    floor: parseFloor(floorRaw),
    floors: Number((floorsRaw.match(/地上(\d+)階/) ?? [])[1] ?? 0) || null,
    structure: blank(value('建物構造')),
    direction,
    twoOk,
    moveIn,
    features: [...new Set(features)],
    image: slides[0] ?? null,
  };
}
