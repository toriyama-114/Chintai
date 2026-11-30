// 取得が同時に 2 つ走らないようにするための印（ロックファイル）。
// 2 つ同時に走ると、相手のサイトへのアクセス間隔が半分になり、保存するデータも取り合いになる。
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: プロセスはあるが、確認する権限がない
    return err?.code === 'EPERM';
  }
}

async function holder(path) {
  try {
    const { pid } = JSON.parse(await readFile(path, 'utf8'));
    return Number.isInteger(pid) && pid !== process.pid && alive(pid) ? pid : null;
  } catch {
    return null;
  }
}

/**
 * ロックを取る。ほかの取得が動いていれば waitMs まで待ち、それでも終わらなければ例外。
 * 返す関数を呼ぶとロックを外す（異常終了しても、次回は持ち主のプロセスがいないことを見て取り直せる）。
 */
export async function acquireLock(path, { waitMs = 0, pollMs = 30_000, log = () => {} } = {}) {
  const start = Date.now();
  for (let pid = await holder(path); pid !== null; pid = await holder(path)) {
    if (Date.now() - start >= waitMs) throw new Error(`別の取得が実行中です（プロセス ${pid}）。終わってから実行してください。`);
    if (Date.now() - start < pollMs) log(`別の取得が実行中のため、終わるのを待ちます（最大 ${Math.round(waitMs / 60000)} 分）。`);
    await new Promise((r) => setTimeout(r, pollMs));
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
  let released = false;
  return async () => {
    if (released) return;
    released = true;
    await rm(path, { force: true });
  };
}
