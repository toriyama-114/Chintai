// 共有ボードに残っている検索条件の変更を、手元のログ（conditions.log）に書き足す。
//
//   npm run conditions
//
// - 共有ボードは読むだけで、書き込まない。
// - 共有ボードの履歴は新しい 30 件までしか残らないが、このログには消さずに追記していく。
// - 毎朝の取得（npm run fetch）のたびにも実行される。
// - ログには検索条件（通勤先の駅など）がそのまま入るので、.gitignore 済み。公開しないこと。
import { webcrypto } from 'node:crypto';
import { existsSync } from 'node:fs';
import { appendFile, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const KEY_PATH = resolve(ROOT, 'data.key');
const CONFIG_PATH = resolve(ROOT, 'src/board-config.ts');
export const LOG_PATH = resolve(ROOT, 'conditions.log');

// ---- 表示名（アプリの画面と同じ言葉。src/lib/conditions.ts・src/data/properties.ts と合わせる） ----

const LAYOUTS = { '1r': 'ワンルーム', '4k': '4K以上' };
const TYPES = { m: 'マンション', a: 'アパート', h: '一戸建て' };
const STRUCTS = { rc: '鉄筋系', steel: '鉄骨系', wood: '木造' };
const SORTS = {
  rec: 'おすすめ順',
  cheap: '賃料が安い順',
  pricey: '賃料が高い順',
  wide: '面積が広い順',
  newer: '築年数が新しい順',
  near: '駅から近い順',
  office: '会社まで近い順',
  fresh: '新着順',
  commute: '通勤時間が短い順',
  fair: '通勤時間の差が小さい順',
};
export const FEATURES = {
  bt: 'バス・トイレ別',
  f2: '2階以上',
  wash: '室内洗濯機置場',
  sink: '独立洗面台',
  al: 'オートロック',
  reheat: '追い焚き機能',
  ac: 'エアコン付き',
  pet: 'ペット相談可',
  park: '駐車場あり',
  top: '最上階',
  corner: '角部屋',
  south: '南向き',
  now: '即入居可',
  share: 'ルームシェア可',
  music: '楽器相談可',
  stove2: 'コンロ2口以上',
  gas: 'ガスコンロ対応',
  ih: 'IHクッキングヒーター',
  sysk: 'システムキッチン',
  counter: 'カウンターキッチン',
  washlet: '温水洗浄便座',
  dryer: '浴室乾燥機',
  monitor: 'TVモニター付きインターホン',
  camera: '防犯カメラ',
  floor: 'フローリング',
  wic: 'ウォークインクローゼット',
  heat: '床暖房',
  balcony: 'バルコニー',
  net: 'インターネット無料',
  citygas: '都市ガス',
  box: '宅配ボックス',
  ev: 'エレベーター',
  bike: '駐輪場',
  nodep: '敷金なし',
  nokey: '礼金なし',
};

const SOURCES = { suumo: 'SUUMO', droom: 'D-ROOM', housemate: 'ハウスメイト', hebel: 'ヘーベルメゾン', eheya: 'いい部屋ネット', pitat: 'ピタットハウス', rehouse: '三井のリハウス' };

const commute = (v) => {
  const [station, max] = v.split('~');
  return max ? `${station} ${max}分以内` : station;
};

/** 1 つの値だけを持つ条件: [キー, 名前, 値の表し方, 指定が無いときの値] */
const SINGLE = [
  ['c1', 'Aさんの通勤先', commute],
  ['c2', 'Bさんの通勤先', commute],
  ['rl', '賃料の下限', (v) => `${v}万円`],
  ['rh', '賃料の上限', (v) => `${v}万円`],
  ['fee', '管理費', (v) => (v === '1' ? '込みで計算' : '含めない'), '0'],
  ['wk', '駅徒歩', (v) => `${v}分以内`],
  ['al', '面積の下限', (v) => `${v}㎡`],
  ['ah', '面積の上限', (v) => `${v}㎡`],
  ['age', '築年数', (v) => (v === '0' ? '新築' : `${v}年以内`)],
  ['two', '二人入居', (v) => (v === '0' ? '指定しない' : '不可を除く'), '1'],
  ['ns', 'SUUMO に無い部屋', (v) => (v === '1' ? 'だけにする' : '指定しない'), '0'],
  ['new', '新着', (v) => (v === '1' ? '本日' : `${v}日以内`)],
  ['so', '並び順', (v) => SORTS[v] ?? v, 'rec'],
];

/** 複数の値を持つ条件: [キー, 名前, 値の表し方] */
const LISTS = [
  ['ar', 'エリア', (v) => v],
  ['st', '駅', (v) => `${v}駅`],
  ['ly', '間取り', (v) => LAYOUTS[v] ?? v.toUpperCase()],
  ['bt', '建物', (v) => TYPES[v] ?? v],
  ['sc', '構造', (v) => STRUCTS[v] ?? v],
  ['f', 'こだわり', (v) => FEATURES[v] ?? v],
  ['src', '掲載元', (v) => SOURCES[v] ?? v],
];

/** クエリ文字列を、% エンコードを外した決まった形にそろえる（同じ条件なら同じ文字列になる） */
export function plainQuery(q) {
  return [...new URLSearchParams(q)].map(([k, v]) => `${k}=${v}`).join('&');
}

/**
 * 前の条件から何が変わったかを、1 行の文にする。変わっていなければ空文字。
 * before が null のとき（最初の記録）は、設定されている条件をすべて並べる。
 */
export function describeChange(before, after) {
  const a = new URLSearchParams(before ?? '');
  const b = new URLSearchParams(after);
  const first = before === null;
  const parts = [];
  for (const [key, name, show, fallback] of SINGLE) {
    const from = a.get(key) ?? fallback ?? null;
    const to = b.get(key) ?? fallback ?? null;
    if (from === to) continue;
    const label = (v) => (v === null ? '指定なし' : show(v));
    parts.push(first ? `${name} ${label(to)}` : `${name} ${label(from)} → ${label(to)}`);
  }
  for (const [key, name, show] of LISTS) {
    const from = (a.get(key) ?? '').split('.').filter(Boolean);
    const to = (b.get(key) ?? '').split('.').filter(Boolean);
    if (first) {
      if (to.length) parts.push(`${name} ${to.map(show).join('・')}`);
      continue;
    }
    const added = to.filter((v) => !from.includes(v)).map((v) => `＋${show(v)}`);
    const removed = from.filter((v) => !to.includes(v)).map((v) => `−${show(v)}`);
    if (added.length + removed.length > 0) parts.push(`${name} ${[...added, ...removed].join(' ')}`);
  }
  return parts.join(' ／ ');
}

const timeLabel = (at) => new Date(at).toLocaleString('sv-SE', { timeZone: 'Asia/Tokyo' });

/** ログの 1 件は 2 行: 「日時  何が変わったか」と、字下げした「その時点の条件（クエリ文字列）」 */
const HEAD = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})  /;

/** すでにログにある内容 → { seen: 記録済みの「日時|条件」, last: 最後に記録した条件 } */
export function parseLog(text) {
  const seen = new Set();
  let last = null;
  let time = null;
  for (const line of text.split(/\r?\n/)) {
    const head = line.match(HEAD);
    if (head) time = head[1];
    else if (time && line.startsWith('    ')) {
      last = line.slice(4);
      seen.add(`${time}|${last}`);
      time = null;
    }
  }
  return { seen, last };
}

/**
 * まだログに無い変更を、ログに書き足す行にする。
 * entries は共有ボードから読んだ { q, at } の一覧（順不同でよい）。
 */
export function newLogLines(logText, entries) {
  const { seen, last } = parseLog(logText);
  let prev = last;
  const lines = [];
  for (const e of [...entries].sort((x, y) => x.at - y.at)) {
    const q = plainQuery(e.q);
    const time = timeLabel(e.at);
    if (seen.has(`${time}|${q}`)) continue;
    seen.add(`${time}|${q}`);
    // 同じ条件を保存し直しただけのものは、変更として数えない
    if (q === prev) continue;
    const change = describeChange(prev, q);
    lines.push(`${time}  ${prev === null ? `最初の記録: ${change || '条件なし'}` : change || '表示上の違いのみ'}`, `    ${q || '(条件なし)'}`);
    prev = q;
  }
  return lines;
}

/** 共有ボードの検索条件と履歴を読む（読むだけ）。→ [{ q, at }] */
export async function readBoardConditions({ dbUrl, keyB64, fetchFn = fetch }) {
  const { subtle } = webcrypto;
  const raw = Buffer.from(keyB64, 'base64url');
  const aes = await subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  const hash = await subtle.digest('SHA-256', Buffer.concat([Buffer.from('board:'), raw]));
  const boardId = Buffer.from(hash).toString('hex').slice(0, 32);

  const open = async (sealed) => {
    if (typeof sealed !== 'string') return null;
    try {
      const bytes = Buffer.from(sealed, 'base64');
      const plain = await subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, aes, bytes.subarray(12));
      const value = JSON.parse(Buffer.from(plain).toString('utf8'));
      return typeof value?.q === 'string' && typeof value?.at === 'number' ? { q: value.q, at: value.at } : null;
    } catch {
      return null;
    }
  };

  const res = await fetchFn(`${dbUrl.replace(/\/+$/, '')}/boards/${boardId}.json`);
  if (!res.ok) throw new Error(`共有ボードを読めませんでした（${res.status}）`);
  const data = await res.json();
  const all = await Promise.all([...Object.values(data?.hist ?? {}), data?.cond].map(open));
  return all.filter(Boolean);
}

/**
 * 共有ボードを読み、新しい変更を conditions.log に書き足す。→ 書き足した行（無ければ空）。
 * 鍵や保存先が無ければ何もしない（null を返す）。
 */
export async function updateConditionLog({ logPath = LOG_PATH, fetchFn } = {}) {
  if (!existsSync(KEY_PATH)) return null;
  const dbUrl = (await readFile(CONFIG_PATH, 'utf8')).match(/BOARD_DB_URL\s*=\s*'([^']+)'/)?.[1];
  if (!dbUrl) return null;
  const keyB64 = (await readFile(KEY_PATH, 'utf8')).trim();
  const entries = await readBoardConditions({ dbUrl, keyB64, fetchFn });
  const logText = existsSync(logPath) ? await readFile(logPath, 'utf8') : '';
  const lines = newLogLines(logText, entries);
  if (lines.length) await appendFile(logPath, `${lines.join('\n')}\n`);
  return lines;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  updateConditionLog().then(
    (lines) => {
      if (lines === null) console.log('[conditions] 鍵（data.key）か共有ボードの保存先がありません。');
      else if (lines.length === 0) console.log('[conditions] 新しい変更はありません → conditions.log');
      else console.log(`${lines.join('\n')}\n[conditions] ${lines.length / 2} 件の変更を書き足しました → conditions.log`);
    },
    (err) => {
      console.error(`[conditions] ${err?.message ?? err}`);
      process.exit(1);
    },
  );
}
