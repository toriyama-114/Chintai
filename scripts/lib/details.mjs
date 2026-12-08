// 掲載サイトの部屋に、詳細ページから読んだ項目を付ける（いい部屋ネット・ヘーベルメゾン・ピタットハウス・三井のリハウスで共通）。
//
// - 一度読んだ詳細はファイル（path）に保存して使い回す。賃料が変わったか、30 日たったら読み直す。
// - 1 回に新しく読む件数には上限（limit）がある。あふれた部屋は「初めて見つけた日」を覚えておき、次の回に読む
//   （読めた回に、その日付で載せる。新着やドラフトに出る日がずれないように）。
// - アクセスを断られたら（403・429）、そこで読むのをやめる。ここまでに読めた分と、保存済みの分は使う。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { BlockedError, NotFoundError } from '../suumo/client.mjs';

/** 保存した詳細を使い回す日数。過ぎたら取り直す */
const DETAIL_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return fallback;
  }
}

/**
 * rooms（検索結果の部屋。id・rent・name を持つ）に詳細を付けて、アプリが読む形の物件の配列を返す。
 * - read(room) は詳細を読む関数。募集が終わっていてデータが無ければ null を返す
 * - build(room, detail, firstSeen) は物件を組み立てる関数。取得条件に合わなければ null を返す
 * - keep(property) が false の物件は載せない（最寄り駅が挙げた駅でない、など）。詳細は保存して、次の回に読み直さない
 * - firstSeenOf(id, room) は、その物件を初めて見つけた日を返す関数
 */
export async function attachDetails({ rooms, path, limit = Infinity, label, log, read, build, firstSeenOf, keep = () => true, farLabel = '最寄り駅が別の駅の' }) {
  const saved = await readJson(path, {});
  const details = saved.details ?? {};
  /** 検索結果で見つけたが、まだ詳細を読めていない部屋（ID → 初めて見つけた日） */
  const waiting = saved.waiting ?? {};
  const max = Math.max(0, limit);
  const now = Date.now();
  const keptDetails = {};
  const keptWaiting = {};
  const out = [];
  let fetched = 0;
  let skipped = 0;
  let far = 0;
  let blocked = null;
  for (const room of rooms) {
    const firstSeen = room.id in waiting ? waiting[room.id] : firstSeenOf(room.id, room);
    let detail = details[room.id];
    const fresh = detail && detail.rent === room.rent && now - Date.parse(detail.fetchedAt) < DETAIL_MAX_AGE_MS;
    if (!fresh && fetched < max && !blocked) {
      try {
        const parsed = await read(room);
        fetched++;
        if (fetched % 50 === 0) log(`${label}: 詳細を ${fetched} 件取得しました。`);
        if (!parsed) {
          skipped++;
          continue;
        }
        detail = { ...parsed, rent: room.rent, fetchedAt: new Date().toISOString() };
      } catch (err) {
        if (err instanceof BlockedError) {
          blocked = err;
        } else {
          // 募集が終わったばかりの部屋など。詳細が無いと設備や二人入居の可否が分からないので、その部屋は載せない
          skipped++;
          if (!(err instanceof NotFoundError)) log(`${label}: ${room.name} の詳細を取得できませんでした（${err?.message ?? err}）。`);
          continue;
        }
      }
    }
    if (!detail) {
      // まだ詳細を読めていない部屋。次の回に読む
      keptWaiting[room.id] = firstSeen;
      continue;
    }
    keptDetails[room.id] = detail;
    const property = build(room, detail, firstSeen);
    if (property && !keep(property)) far++;
    else if (property) out.push(property);
  }

  // いま掲載されている部屋の分だけ、詳細の保存を残す
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ details: keptDetails, waiting: keptWaiting }));
  const left = Object.keys(keptWaiting).length;
  log(
    `${label}: ${out.length} 部屋（詳細の新規取得 ${fetched} 件、取得できず除外 ${skipped} 件${far ? `、${farLabel} ${far} 部屋は除外` : ''}` +
      `${left ? `、詳細をまだ読めていない ${left} 部屋は次の回に読みます` : ''}）。`,
  );
  if (blocked) log(`${label}: 詳細の取得を途中でやめました: ${blocked.message}`);
  return out;
}
