// ローカルで動かすときだけ有効な API（Vite の dev / preview サーバーに組み込む）。
//
//   GET /api/detail?id=s000111310264
//     物件を開いたときに、その 1 件だけ SUUMO の詳細ページを取得して返す。
//     結果は public/data/details.json に保存し、同じ物件を二度取りに行かない。
//
// 公開サイト（GitHub Pages）にはこの API は無いので、アプリ側は失敗しても何もしない。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from './client.mjs';
import { parseDetail } from './parse.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DETAILS_PATH = resolve(ROOT, 'public/data/details.json');
/** 詳細は 7 日たったら取り直す */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function suumoApi() {
  const client = createClient({ delayMs: 2500 });
  let cache = null;

  async function load() {
    if (cache) return cache;
    try {
      cache = JSON.parse(await readFile(DETAILS_PATH, 'utf8'));
    } catch {
      cache = {};
    }
    return cache;
  }

  async function save() {
    await mkdir(dirname(DETAILS_PATH), { recursive: true });
    await writeFile(DETAILS_PATH, JSON.stringify(cache));
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const id = url.searchParams.get('id') ?? '';
    const send = (status, body) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(body));
    };
    // 物件 ID 以外は受け付けない（任意の URL を取りに行かせない）
    const m = id.match(/^s(\d{5,15})$/);
    if (!m) return send(400, { error: 'bad id' });

    const details = await load();
    const hit = details[id];
    if (hit && Date.now() - Date.parse(hit.fetchedAt) < MAX_AGE_MS) return send(200, hit);

    try {
      const html = await client.get(`/chintai/jnc_${m[1]}/`);
      const detail = { ...parseDetail(html), fetchedAt: new Date().toISOString() };
      details[id] = detail;
      await save();
      send(200, detail);
    } catch (err) {
      send(502, { error: String(err?.message ?? err) });
    }
  }

  const middleware = (req, res, next) => {
    if (!req.url?.startsWith('/api/detail')) return next();
    handle(req, res).catch(next);
  };

  return {
    name: 'suumo-local-api',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
