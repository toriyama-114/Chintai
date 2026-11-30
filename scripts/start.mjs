// 自分たち用にアプリを起動する。
//
//   npm start               … データが古ければ（20 時間以上前なら）取得し直してから起動
//   npm start -- --no-fetch … 取得せずに起動
//
// 同じ Wi-Fi にいるスマホからも開けるよう、LAN 向けにも待ち受ける（起動時に URL が表示される）。
import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_PATH, fetchAll } from './fetch-suumo.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STALE_MS = 20 * 60 * 60 * 1000;

async function dataAgeMs() {
  try {
    return Date.now() - (await stat(DATA_PATH)).mtimeMs;
  } catch {
    return Infinity;
  }
}

const age = await dataAgeMs();
if (!process.argv.includes('--no-fetch') && age > STALE_MS) {
  console.log(age === Infinity ? '[start] 物件データがまだ無いので取得します。' : '[start] 物件データが古いので取得し直します。');
  try {
    await fetchAll();
  } catch (err) {
    console.error(`[start] 取得に失敗しました: ${err?.message ?? err}`);
    console.error(age === Infinity ? '[start] サンプルデータで起動します。' : '[start] 前回のデータのまま起動します。');
  }
}

const vite = spawn(process.execPath, [resolve(ROOT, 'node_modules/vite/bin/vite.js'), '--host'], { cwd: ROOT, stdio: 'inherit' });
vite.on('exit', (code) => process.exit(code ?? 0));
