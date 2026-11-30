// 取得済みの物件データを暗号化して、GitHub の data ブランチに置く（リモート閲覧用）。
//
//   npm run publish-data
//
// - 鍵は data.key に保存する（.gitignore 済み）。無ければ新しく作る。
// - data ブランチは毎回 1 コミットだけの状態で上書きする（履歴を残さない）。
// - 鍵付きのリンクを remote-link.txt に書き出す（.gitignore 済み）。このリンクを知っている人だけが実データを見られる。
// - 鍵を作り直したいときは data.key を消してから実行する（古いリンクは使えなくなる）。
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compactDataset } from './compact.mjs';
import { encryptJson, newKey } from './crypto.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_PATH = resolve(ROOT, 'public/data/properties.json');
const KEY_PATH = resolve(ROOT, 'data.key');
const LINK_PATH = resolve(ROOT, 'remote-link.txt');
const BRANCH = 'data';
const FILE = 'properties.enc';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** GitHub のリモート URL → GitHub Pages の URL */
export function pagesUrl(remote) {
  const m = remote.match(/github\.com[:/]([^/]+)\/(.+?)(?:\.git)?$/);
  if (!m) throw new Error(`GitHub のリモートではないため、公開サイトの URL が分かりません: ${remote}`);
  return `https://${m[1].toLowerCase()}.github.io/${m[2]}/`;
}

async function loadKey(log) {
  if (existsSync(KEY_PATH)) return (await readFile(KEY_PATH, 'utf8')).trim();
  const key = newKey();
  await writeFile(KEY_PATH, `${key}\n`);
  log('新しい鍵を作りました（data.key）。');
  return key;
}

export async function publishData({ log = (msg) => console.log(`[publish] ${msg}`) } = {}) {
  if (!existsSync(DATA_PATH)) throw new Error('物件データがありません。先に npm run fetch を実行してください。');
  const dataset = JSON.parse(await readFile(DATA_PATH, 'utf8'));
  const key = await loadKey(log);
  const encrypted = encryptJson(compactDataset(dataset), key);
  const remote = git(ROOT, 'remote', 'get-url', 'origin');

  const tmp = await mkdtemp(join(tmpdir(), 'room-data-'));
  try {
    await writeFile(join(tmp, FILE), encrypted);
    await writeFile(join(tmp, 'README.md'), '暗号化された物件データです。鍵がなければ内容は読めません。\n');
    git(tmp, 'init', '-q', '-b', BRANCH);
    git(tmp, 'add', '-A');
    git(tmp, 'commit', '-q', '-m', `data: ${new Date().toISOString().slice(0, 10)}`);
    git(tmp, 'push', '-q', '--force', remote, `HEAD:refs/heads/${BRANCH}`);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }

  await writeFile(LINK_PATH, `${pagesUrl(remote)}#k=${key}\n`);
  log(`${dataset.properties.length.toLocaleString('ja-JP')} 件を暗号化してアップロードしました（${Math.round(encrypted.length / 1024).toLocaleString('ja-JP')} KB）。`);
  log('鍵付きのリンクは remote-link.txt にあります。このリンクは必要な相手にだけ渡してください。');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  publishData().catch((err) => {
    console.error(`[publish] ${err?.message ?? err}`);
    process.exit(1);
  });
}
