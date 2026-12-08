// 掲載が終わったお気に入りを、共有ボードから外す。毎朝の取得（scripts/fetch-suumo.mjs）の最後に呼ばれる。
//
// - 調べるのは、お気に入りのうち、今回の物件データに無い部屋だけ（別名で引ける部屋はデータにあるものとして扱う）。
//   データに無いのは「募集が終わった」か「取得条件・範囲から外れた」かのどちらかなので、掲載元のページで見分ける。
// - 外すのは、掲載が終わったとはっきり分かったときだけ:
//     SUUMO … 部屋のページが別のページ（建物の紹介など）へ転送される、または 404・410
//     ほかのサイト … 404・410、またはページはあるが部屋のデータが無い
//   読めなかった・判断できなかった部屋は残す（次の朝にもう一度調べる）。
// - 一度にたくさん「終わった」と出たときは、サイトの作りが変わった可能性があるので外さない（ログに出す）。
// - 外したお気に入りは public/data/removed-favorites.json に記録する（あとで戻せるように）。
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEheyaDetail } from './eheya/parse.mjs';
import { ORIGIN as HEBEL, parseHebelDetail } from './hebel/parse.mjs';
import { vault } from './nearby-store.mjs';
import { ORIGIN as PITAT, parsePitatDetail } from './pitat/parse.mjs';
import { ORIGIN as REHOUSE, parseRehouseDetail } from './rehouse/parse.mjs';
import { createClient } from './suumo/client.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const KEY_PATH = resolve(ROOT, 'data.key');
const BOARD_CONFIG_PATH = resolve(ROOT, 'src/board-config.ts');
/** 外したお気に入りの記録 */
export const REMOVED_PATH = resolve(ROOT, 'public/data/removed-favorites.json');

/** これを超える数のお気に入りが一度に「終わった」と出たら、外さずに知らせる */
export const MAX_REMOVALS = 5;

/** SUUMO の部屋のページに部屋の表があるか。無いページ（メンテナンス中など）は判断できないので例外にする（掲載終了は転送で分かる） */
function suumoRoom(html) {
  if (/property_view_table|property_view_note/.test(html)) return {};
  throw new Error('部屋の表がありません');
}

/**
 * 物件 ID → 掲載元と、調べるページ。ID から作れない掲載元（D-ROOM・ハウスメイト）は null。
 * → { source, origin, path, parse }（parse はページ → 部屋のデータ。無ければ null）
 */
export function listingPage(id) {
  let m;
  if ((m = id.match(/^s(\d+)$/))) return { source: 'SUUMO', origin: 'https://suumo.jp', path: `/chintai/jnc_${m[1]}/`, parse: suumoRoom };
  if ((m = id.match(/^b(\d+)$/))) return { source: 'ヘーベルメゾン', origin: HEBEL, path: `/hebel-rooms/search/detail/?clientcorp_room_cd=B${m[1]}`, parse: parseHebelDetail };
  if ((m = id.match(/^e(\d+)$/))) return { source: 'いい部屋ネット', origin: 'https://www.eheya.net', path: `/detail/${m[1]}/`, parse: parseEheyaDetail };
  if ((m = id.match(/^p([0-9A-Za-z_]+)$/))) return { source: 'ピタットハウス', origin: PITAT, path: `/rentDetail/${m[1]}.html`, parse: parsePitatDetail };
  if ((m = id.match(/^r([0-9A-Za-z_]+)$/))) return { source: '三井のリハウス', origin: REHOUSE, path: `/rent/bkdetail/${m[1]}/`, parse: parseRehouseDetail };
  return null;
}

/**
 * 掲載元の応答（{ status, location, text }）→ 'ended'（掲載が終わった）・'open'（募集中）・'unknown'。
 * 転送は、SUUMO で別のページへ移るときだけ「終わった」と見る（ほかのサイトの転送は意味が分からないので判断しない）。
 */
export function judge(page, res) {
  if (res.status === 404 || res.status === 410) return { state: 'ended', why: `ページがありません（HTTP ${res.status}）` };
  if (res.status >= 300 && res.status < 400) {
    const to = new URL(res.location ?? '', page.origin + page.path);
    const same = to.pathname.replace(/\/$/, '') === page.path.split('?')[0].replace(/\/$/, '');
    if (page.source === 'SUUMO' && !same) return { state: 'ended', why: `別のページへ転送されます（${to.pathname}）` };
    return { state: 'unknown', why: `転送されます（${to.pathname}）` };
  }
  if (res.status !== 200) return { state: 'unknown', why: `HTTP ${res.status}` };
  try {
    return page.parse(res.text) ? { state: 'open' } : { state: 'ended', why: '部屋のデータがありません' };
  } catch (err) {
    return { state: 'unknown', why: `ページを読めませんでした（${err?.message ?? err}）` };
  }
}

/**
 * お気に入り favs のうち、物件データ properties に無い部屋を掲載元で調べる。
 * peek(origin, path) は転送を追わずにページを読む関数。→ { ended: [{ id, source, url, why }], open: [id], unknown: [{ id, why }] }
 */
export async function findEndedFavorites({ favs, properties, peek }) {
  const known = new Set(properties.flatMap((p) => [p.id, ...(p.aliases ?? [])]));
  const result = { ended: [], open: [], unknown: [] };
  for (const id of new Set(favs)) {
    if (known.has(id)) continue;
    const page = listingPage(id);
    if (!page) {
      result.unknown.push({ id, why: 'この掲載元は ID からページが分かりません' });
      continue;
    }
    let verdict;
    try {
      verdict = judge(page, await peek(page.origin, page.path));
    } catch (err) {
      verdict = { state: 'unknown', why: String(err?.message ?? err) };
    }
    if (verdict.state === 'ended') result.ended.push({ id, source: page.source, url: page.origin + page.path, why: verdict.why });
    else if (verdict.state === 'open') result.open.push(id);
    else result.unknown.push({ id, why: verdict.why });
  }
  return result;
}

/** 共有ボードのお気に入り（物件 ID）を読む・外す。保存の形は src/lib/board.ts と同じ */
export async function favoriteBoard({ dbUrl, keyB64, fetchFn = fetch }) {
  const v = await vault(keyB64);
  const base = `${dbUrl.replace(/\/+$/, '')}/boards/${v.boardId}/favs`;
  return {
    async list() {
      const res = await fetchFn(`${base}.json`);
      if (!res.ok) throw new Error(`共有ボードを読めませんでした（${res.status}）`);
      const entries = await Promise.all(Object.values((await res.json()) ?? {}).map((x) => v.open(x)));
      return [...new Set(entries.filter((e) => typeof e?.id === 'string').map((e) => e.id))];
    },
    async remove(id) {
      const key = (await v.digest(`fav:${id}:`)).slice(0, 24);
      const res = await fetchFn(`${base}/${key}.json`, { method: 'PUT', body: 'null' });
      if (!res.ok) throw new Error(`お気に入りを外せませんでした（${res.status}）`);
    },
  };
}

/** この PC の鍵（data.key）と保存先（src/board-config.ts）から、共有ボードのお気に入りを開く。どちらかが無ければ null */
export async function localFavoriteBoard(fetchFn = fetch) {
  if (!existsSync(KEY_PATH)) return null;
  const dbUrl = (await readFile(BOARD_CONFIG_PATH, 'utf8')).match(/BOARD_DB_URL\s*=\s*'([^']+)'/)?.[1];
  if (!dbUrl) return null;
  return favoriteBoard({ dbUrl, keyB64: (await readFile(KEY_PATH, 'utf8')).trim(), fetchFn });
}

/**
 * 掲載が終わったお気に入りを外す。→ 外したお気に入りの一覧。
 * recordPath に外した記録を書き足す。peek を渡さなければ、掲載元ごとに取得用のクライアントを作る（3 秒以上の間隔・robots.txt を守る）。
 */
export async function removeEndedFavorites({ board, properties, recordPath, log, peek, delayMs = 3000, now = new Date() }) {
  const clients = new Map();
  const read =
    peek ??
    ((origin, path) => {
      if (!clients.has(origin)) clients.set(origin, createClient({ origin, site: new URL(origin).hostname, delayMs, log }));
      return clients.get(origin).peek(path);
    });
  const favs = await board.list();
  const { ended, open, unknown } = await findEndedFavorites({ favs, properties, peek: read });
  const checked = ended.length + open.length + unknown.length;
  if (!checked) return [];
  log(`お気に入り: データに無い ${checked} 件を掲載元で調べました（掲載終了 ${ended.length} 件、募集中 ${open.length} 件、判断できず ${unknown.length} 件）。`);
  for (const u of unknown) log(`  判断できず（残します）: ${u.id} … ${u.why}`);
  if (ended.length > MAX_REMOVALS) {
    log(`お気に入り: 掲載終了が ${ended.length} 件と多いので、サイトの作りが変わった可能性を考えて外しません。掲載元で確かめてください: ${ended.map((e) => e.id).join(' ')}`);
    return [];
  }
  const removed = [];
  for (const e of ended) {
    try {
      await board.remove(e.id);
      removed.push({ ...e, at: now.toISOString() });
      log(`  掲載終了のためお気に入りから外しました: ${e.id}（${e.source}）… ${e.why}`);
    } catch (err) {
      log(`  お気に入りから外せませんでした: ${e.id} … ${err?.message ?? err}`);
    }
  }
  if (removed.length && recordPath) {
    let past = [];
    try {
      past = JSON.parse(await readFile(recordPath, 'utf8'));
    } catch {
      // 記録がまだ無い
    }
    await mkdir(dirname(recordPath), { recursive: true });
    await writeFile(recordPath, JSON.stringify([...past, ...removed], null, 1));
  }
  return removed;
}
