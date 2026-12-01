// SUUMO の賃貸一覧ページ・物件詳細ページの HTML から、必要な項目だけを取り出す。
// 依存ライブラリなし。ページの構造が変わったらここを直す。

const ENTITIES = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#039;': "'", '&#39;': "'" };

export function text(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&amp;|&lt;|&gt;|&quot;|&#0?39;/g, (m) => ENTITIES[m])
    .replace(/\s+/g, ' ')
    .trim();
}

/** 全角の英数字・記号を半角にする（「ＪＲ」→「JR」） */
export function toHalf(s) {
  return s.replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/　/g, ' ');
}

const pick = (html, re) => {
  const m = html.match(re);
  return m ? text(m[1]) : '';
};

/** 「17.5万円」「20000円」「-」→ 円 */
export function parseMoney(s) {
  const t = toHalf(s).replace(/,/g, '');
  const man = t.match(/([\d.]+)\s*万円/);
  if (man) return Math.round(parseFloat(man[1]) * 10000);
  const yen = t.match(/(\d+)\s*円/);
  return yen ? Number(yen[1]) : 0;
}

/** 「京王井の頭線/駒場東大前駅 歩4分」→ { line, station, walk }。バス便は bus: true で合計分数。 */
export function parseAccess(raw) {
  const s = toHalf(raw).trim();
  const m = s.match(/^(.+?)\/(.+?)駅\s+(.*)$/);
  if (!m) return null;
  const bus = m[3].match(/バス(\d+)分/);
  const walk = m[3].match(/歩(\d+)分/);
  if (!bus && !walk) return null;
  const minutes = (bus ? Number(bus[1]) : 0) + (walk ? Number(walk[1]) : 0);
  return bus ? { line: m[1], station: m[2], walk: minutes, bus: true } : { line: m[1], station: m[2], walk: minutes };
}

/** 「新築」「築4年」→ 築年数 */
export function parseAge(s) {
  if (/新築/.test(s)) return 0;
  const m = toHalf(s).match(/築(\d+)年/);
  return m ? Number(m[1]) : null;
}

/** 「地下1地上4階建」「2階建」「平屋」→ 地上階数 */
export function parseFloors(s) {
  const t = toHalf(s);
  if (/平屋/.test(t)) return 1;
  const m = t.match(/地上(\d+)階建/) ?? t.match(/(\d+)階建/);
  return m ? Number(m[1]) : null;
}

/** 「2階」「1-2階」「B1階」→ 階（地下は負の数、不明は null） */
export function parseFloor(s) {
  const t = toHalf(s);
  const b = t.match(/B(\d+)/i);
  if (b) return -Number(b[1]);
  const m = t.match(/(\d+)/);
  return m ? Number(m[1]) : null;
}

const KNOWN_LAYOUTS = ['1R', '1K', '1DK', '1LDK', '2K', '2DK', '2LDK', '3K', '3DK', '3LDK'];

/** 「ワンルーム」「1SLDK」「5LDK」→ アプリの絞り込み用の間取り区分 */
export function normalizeLayout(raw) {
  const t = toHalf(raw).toUpperCase();
  if (/ワンルーム|^1R/.test(t)) return '1R';
  const n = Number((t.match(/^(\d+)/) ?? [])[1] ?? 1);
  if (n >= 4) return '4LDK';
  const kind = /L/.test(t) ? 'LDK' : /D/.test(t) ? 'DK' : 'K';
  const v = `${n}${kind}`;
  return KNOWN_LAYOUTS.includes(v) ? v : `${n}LDK`;
}

function buildingType(label) {
  if (/マンション/.test(label)) return 'mansion';
  if (/アパート/.test(label)) return 'apartment';
  return 'house';
}

const attr = (tag, name) => (tag.match(new RegExp(`${name}="([^"]*)"`)) ?? [])[1] ?? '';

/**
 * 一覧ページ → 部屋の配列。
 * 同じ建物の同じ部屋が複数の不動産会社から掲載されている場合は 1 件にまとめる。
 */
export function parseList(html) {
  const rooms = [];
  const blocks = html.split('<div class="cassetteitem">').slice(1);

  for (const block of blocks) {
    const [head, ...rows] = block.split('<tbody>');
    const name = pick(head, /cassetteitem_content-title">([\s\S]*?)<\/div>/);
    const address = pick(head, /cassetteitem_detail-col1">([\s\S]*?)<\/li>/);
    const access = [...head.matchAll(/cassetteitem_detail-text">([\s\S]*?)<\/div>/g)]
      .map((m) => parseAccess(text(m[1])))
      .filter(Boolean)
      .sort((a, b) => Number(Boolean(a.bus)) - Number(Boolean(b.bus)) || a.walk - b.walk);
    const col3 = (head.match(/cassetteitem_detail-col3">([\s\S]*?)<\/li>/) ?? [])[1] ?? '';
    const [ageText = '', floorsText = ''] = [...col3.matchAll(/<div>([\s\S]*?)<\/div>/g)].map((m) => text(m[1]));
    const buildingImg = (head.match(/<img[^>]*>/) ?? [''])[0];
    const type = buildingType(pick(head, /ui-pct--util1">([\s\S]*?)<\/span>/));
    const seen = new Set();

    for (const row of rows) {
      const link = (row.match(/<a[^>]*js-cassette_link_href[^>]*>/) ?? [''])[0];
      const id = (attr(link, 'href').match(/jnc_(\d+)/) ?? [])[1];
      if (!id) continue;

      const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
      const floorText = cells[2] ? text(cells[2]) : '';
      const rent = parseMoney(pick(row, /cassetteitem_price--rent">([\s\S]*?)<\/li>/));
      const fee = parseMoney(pick(row, /cassetteitem_price--administration">([\s\S]*?)<\/span>/));
      const deposit = parseMoney(pick(row, /cassetteitem_price--deposit">([\s\S]*?)<\/span>/));
      const keyMoney = parseMoney(pick(row, /cassetteitem_price--gratuity">([\s\S]*?)<\/span>/));
      const layoutLabel = toHalf(pick(row, /cassetteitem_madori">([\s\S]*?)<\/span>/));
      const area = parseFloat(toHalf(pick(row, /cassetteitem_menseki">([\s\S]*?)<\/span>/))) || 0;
      if (!rent || !area || !access.length) continue;

      // 同じ建物・階・賃料・間取り・面積なら同じ部屋の重複掲載とみなす
      const dupKey = [floorText, rent, fee, layoutLabel, area].join('|');
      if (seen.has(dupKey)) continue;
      seen.add(dupKey);

      const thumb = (row.match(/<img[^>]*casssetteitem_other-thumbnail-img[^>]*>/) ?? [''])[0];
      rooms.push({
        id: `s${id}`,
        url: `https://suumo.jp/chintai/jnc_${id}/`,
        name: toHalf(name),
        address: toHalf(address),
        access,
        type,
        age: parseAge(ageText),
        floors: parseFloors(floorsText),
        floor: parseFloor(floorText),
        rent,
        fee,
        deposit,
        keyMoney,
        layout: normalizeLayout(layoutLabel),
        layoutLabel,
        area,
        isNew: /cassetteitem_other-checkbox--newarrival/.test(row),
        plan: attr(thumb, 'rel') || null,
        image: attr(buildingImg, 'rel') || null,
      });
    }
  }

  return {
    rooms,
    /** 次のページへのリンク（「次へ」）があるか */
    hasNext: /<p class="pagination-parts">(?:(?!<\/p>)[\s\S])*?次へ/.test(html),
    /** ページを最後まで受け取れているか（途中で切れた HTML は、建物の数が足りなくなる） */
    complete: /<\/html>/i.test(html),
    buildings: blocks.length,
    total: Number((html.match(/paginate_set-hit">\s*([\d,]+)/) ?? [])[1]?.replace(/,/g, '') ?? 0),
  };
}

// 詳細ページの「部屋の特徴・設備」の語句 → アプリのこだわり条件 ID
const FEATURE_WORDS = [
  ['bt', /バス\s*トイレ別/],
  ['wash', /室内洗濯/],
  ['sink', /洗面化粧台|独立洗面|洗面所独立/],
  ['al', /オートロック/],
  ['reheat', /追焚|追い焚|追いだき/],
  ['ac', /エアコン/],
  ['pet', /ペット相談|ペット可/],
  ['park', /駐車場/],
  ['corner', /角住戸|角部屋/],
  ['share', /ルームシェア/],
  ['music', /楽器相談|楽器可/],
  ['stove2', /2口コンロ|3口以上コンロ|コンロ2口|3口コンロ/],
  ['gas', /ガスコンロ/],
  ['ih', /IH/],
  ['sysk', /システムキッチン/],
  ['counter', /カウンターキッチン|対面式キッチン|対面キッチン/],
  ['washlet', /温水洗浄便座/],
  ['dryer', /浴室乾燥/],
  ['monitor', /TVインターホン|TVモニタ|モニター付/],
  ['camera', /防犯カメラ/],
  ['floor', /フローリング/],
  ['wic', /ウォークインクロ/],
  ['heat', /床暖房/],
  ['balcony', /バルコニー|ベランダ/],
  ['net', /ネット使用料不要|インターネット無料|ネット無料/],
  ['citygas', /都市ガス/],
  ['box', /宅配ボックス/],
  ['ev', /エレベーター/],
  ['bike', /駐輪場/],
];

/** 詳細ページ → 一覧では分からない項目 */
export function parseDetail(html) {
  const table = {};
  for (const m of html.matchAll(/<th[^>]*>([\s\S]*?)<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>/g)) {
    const key = text(m[1]).replace(/\s+/g, '');
    if (!(key in table)) table[key] = toHalf(text(m[2]));
  }
  const blank = (v) => (!v || v === '-' ? null : v);

  const i = html.indexOf('部屋の特徴・設備');
  let equipment = '';
  if (i >= 0) {
    const rest = html.slice(i);
    const end = rest.search(/<\/(?:ul|div|section)>/);
    equipment = toHalf(text(rest.slice('部屋の特徴・設備'.length, end > 0 ? end : 3000)));
  }

  const features = FEATURE_WORDS.filter(([, re]) => re.test(equipment)).map(([id]) => id);
  const direction = blank(table['向き']);
  if (direction && direction.includes('南')) features.push('south');
  const moveIn = blank(table['入居']);
  if (moveIn && /即/.test(moveIn)) features.push('now');

  // 条件欄に「二人入居可」「二人入居相談」があれば可、「二人入居不可」や単身者限定なら不可
  const conditions = blank(table['条件']);
  let twoOk = null;
  if (conditions) {
    if (/二人入居不可/.test(conditions)) twoOk = false;
    else if (/二人入居/.test(conditions)) twoOk = true;
    else if (/単身者限定/.test(conditions)) twoOk = false;
  }
  if (/ルームシェア可|ルームシェア相談/.test(conditions ?? '')) features.push('share');
  if (/ペット相談|ペット可/.test(conditions ?? '')) features.push('pet');

  return {
    twoOk,
    conditions,
    features: [...new Set(features)],
    structure: blank(table['構造']),
    direction,
    moveIn,
    layoutDetail: blank(table['間取り詳細']),
    contract: blank(table['契約期間']),
    guarantee: blank(table['保証会社']),
    otherInitial: blank(table['ほか初期費用']),
    otherCosts: blank(table['ほか諸費用']),
    insurance: blank(table['損保']),
    parking: blank(table['駐車場']),
    notes: blank(table['備考']),
    updated: blank(table['情報更新日']),
    equipment: equipment || null,
  };
}
