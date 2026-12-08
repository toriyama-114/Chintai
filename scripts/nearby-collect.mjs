// いまお気に入りに入っている部屋の周辺施設を、まだ調べていないものだけ調べてクラウドに残す。
//
//   npm run nearby
//   npm run nearby -- s000107437930 s000111363316 …   （お気に入りに加えて、ドラフトなどの部屋も調べる）
//
// - お気に入りは共有ボードから読むだけで、書き換えない。
// - ふだんはアプリがお気に入りに足したときに自動で調べる（src/lib/nearby-collect.ts）。これは、まとめて埋めたいとき用。
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nearbyLookup } from './nearby.mjs';
import { isFresh, nearbyStore, toSaved } from './nearby-store.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** 共有ボードのお気に入り（物件 ID）を読む。 */
export async function readFavs(store, dbUrl, fetchFn = fetch) {
  const res = await fetchFn(`${dbUrl.replace(/\/+$/, '')}/boards/${store.vault.boardId}/favs.json`);
  if (!res.ok) throw new Error(`共有ボードを読めませんでした（${res.status}）`);
  const entries = await Promise.all(Object.values((await res.json()) ?? {}).map((v) => store.vault.open(v)));
  return entries.filter((e) => typeof e?.id === 'string').map((e) => e.id);
}

/**
 * お気に入りの部屋のうち、保存済みの結果が無い（古い・住所が変わった）ものを調べて保存する。
 * → { saved: 調べて保存した部屋, kept: 保存済みだった部屋, failed: 調べられなかった部屋, missing: 一覧に無い部屋 }
 */
export async function collect({ favs, rooms, store, nearby = nearbyLookup(), log = () => {} }) {
  const byId = new Map();
  for (const room of rooms) for (const id of [room.id, ...(room.aliases ?? [])]) byId.set(id, room);
  const result = { saved: [], kept: [], failed: [], missing: [] };
  const seen = new Set();
  for (const favId of favs) {
    const room = byId.get(favId);
    if (!room?.address) {
      result.missing.push(favId);
      continue;
    }
    if (seen.has(room.id)) continue;
    seen.add(room.id);
    const label = `${room.name}${room.room ? ` ${room.room}` : ''}（${room.address}）`;
    if (isFresh(await store.load(room.id), room.address)) {
      result.kept.push(room.id);
      log(`保存済み  ${label}`);
      continue;
    }
    const found = await nearby(room.address);
    if (!found?.groups) {
      result.failed.push(room.id);
      log(`調べられず ${label}`);
      continue;
    }
    await store.put(toSaved(room.id, room.address, found));
    result.saved.push(room.id);
    log(`保存した  ${label}  ${found.groups.map((g) => `${g.label}${g.places.length}`).join(' ')}`);
  }
  return result;
}

async function main() {
  const keyPath = resolve(ROOT, 'data.key');
  const dbUrl = (await readFile(resolve(ROOT, 'src/board-config.ts'), 'utf8')).match(/BOARD_DB_URL\s*=\s*'([^']+)'/)?.[1];
  if (!existsSync(keyPath) || !dbUrl) {
    console.log('鍵（data.key）か共有ボードの設定が無いので、何もしません。');
    return;
  }
  const store = await nearbyStore({ dbUrl, keyB64: (await readFile(keyPath, 'utf8')).trim() });
  const favs = await readFavs(store, dbUrl);
  const extra = process.argv.slice(2).filter((id) => /^(?:[sdheb]\d{1,24}|[pr][0-9A-Za-z_]{1,32})$/.test(id));
  const { properties } = JSON.parse(await readFile(resolve(ROOT, 'public/data/properties.json'), 'utf8'));
  console.log(`お気に入り ${favs.length} 件${extra.length ? `とほかの部屋 ${extra.length} 件` : ''}の周辺施設を確かめます。`);
  const r = await collect({ favs: [...favs, ...extra], rooms: properties, store, log: (line) => console.log(line) });
  console.log(`調べて保存 ${r.saved.length} 件・保存済み ${r.kept.length} 件・調べられず ${r.failed.length} 件・募集が終わって一覧に無い ${r.missing.length} 件`);
  if (r.failed.length) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
