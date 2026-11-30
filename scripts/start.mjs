// 自分たち用にアプリを起動する。
//
//   npm start               … 起動する。データが古ければ（20 時間以上前なら）裏で取得し直す
//   npm start -- --no-fetch … 取得せずに起動
//   npm start -- --lan      … 同じネットワークの他の端末からも開けるようにする
//
// 既定ではこの PC の中からしか開けない。--lan を付けると、PC がつながっているすべてのネットワーク
// （自宅の Wi-Fi のほか、VPN や Tailscale なども含む）に向けて待ち受けるので、必要なときだけ使う。
import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_PATH, fetchAll } from './fetch-suumo.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const STALE_MS = 20 * 60 * 60 * 1000;

/**
 * 起動時にデータをどう扱うか。
 *   'first'      … まだデータが無い。取得してから起動する（無いと何も表示できないため）
 *   'background' … データはあるが古い。先に起動して、取得は裏で進める
 *   'none'       … 取得しない
 */
export function fetchPlan(ageMs, { noFetch = false } = {}) {
  if (noFetch) return 'none';
  if (ageMs === Infinity) return 'first';
  return ageMs > STALE_MS ? 'background' : 'none';
}

async function dataAgeMs() {
  try {
    return Date.now() - (await stat(DATA_PATH)).mtimeMs;
  } catch {
    return Infinity;
  }
}

async function refresh() {
  try {
    await fetchAll();
    return true;
  } catch (err) {
    console.error(`[start] 取得に失敗しました: ${err?.message ?? err}`);
    return false;
  }
}

async function main() {
  const plan = fetchPlan(await dataAgeMs(), { noFetch: process.argv.includes('--no-fetch') });

  if (plan === 'first') {
    console.log('[start] 物件データがまだ無いので、取得してから起動します（数分かかります）。');
    if (!(await refresh())) console.error('[start] 物件データが無いまま起動します（画面には案内だけが出ます）。');
  }

  const args = [resolve(ROOT, 'node_modules/vite/bin/vite.js'), ...(process.argv.includes('--lan') ? ['--host'] : [])];
  const vite = spawn(process.execPath, args, { cwd: ROOT, stdio: 'inherit' });
  vite.on('exit', (code) => process.exit(code ?? 0));

  if (plan === 'background') {
    console.log('[start] 物件データが古いので、裏で取得し直します。終わるまでは前回のデータを表示します。');
    if (await refresh()) console.log('[start] 物件データを更新しました。ブラウザを再読み込みすると反映されます。');
    else console.error('[start] 前回のデータのまま表示を続けます。');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
