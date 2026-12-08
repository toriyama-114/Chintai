// PC のローカル版で動く、AI評価の API（/api/favorite-review）。
// - 採点の基準と OpenAI の呼び出しは scripts/review-core.mjs（公開サイトのブラウザと共用）。
// - 評価はこの PC の .room-reviews/ に保存し、鍵（data.key）があればクラウドにも送る（scripts/review-cloud.mjs）。
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { nearbyLookup } from './nearby.mjs';
import { defaultCloud } from './review-cloud.mjs';
import { buildReview, DEFAULT_MODEL, describeProblem, generateReview, topicIds, validScore } from './review-core.mjs';

const directory = fileURLToPath(new URL('../.room-reviews/', import.meta.url));
const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function validTopics(topics) {
  return Array.isArray(topics) && topics.length === topicIds.length && topicIds.every((id) => topics.some((t) =>
    t?.id === id && ['title', 'finding', 'comment', 'check'].every((k) => typeof t[k] === 'string')
    && Array.isArray(t.evidence) && t.evidence.every((v) => typeof v === 'string')));
}

const validFacts = (facts) => Array.isArray(facts) && facts.length > 0 && facts.length <= 60
  && facts.every((line) => typeof line === 'string' && line.length > 0 && line.length <= 2000);
const validId = (id) => typeof id === 'string' && /^(?:[sdheb]\d{1,24}|[pr][0-9A-Za-z_]{1,32})$/.test(id);

// Windows では、ちょうど読まれている最中のファイルを置き換えられないことがある（画面が進み具合を読みに来たときなど）。
// 採点し直しにならないよう、少し待って置き換え直す。
async function replace(temp, target) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(temp, target);
    } catch (error) {
      if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)));
    }
  }
}

const withLocalKey = (facts) => generateReview(facts, { apiKey: process.env.OPENAI_API_KEY, model: process.env.CHINTAI_REVIEW_MODEL || DEFAULT_MODEL });

// cloud は、クラウドの保存先を作る関数（使わないときは null）。テストでは実際の保存先に触れないよう、既定では使わない。
export function reviewApi({ storageDir = directory, generate = withLocalKey, nearby = nearbyLookup(), cloud = process.env.VITEST ? null : defaultCloud } = {}) {
  const running = new Set();
  const errors = new Map();

  // ---- クラウドへの保存（鍵付きリンクを開いた端末から評価を読めるようにする） ----
  // どの評価を送ったかを保存先の隣に控えておき、送り残し（通信できなかった分・この機能を入れる前の分）だけを送る。
  const sentPath = join(storageDir, '.cloud.json');
  let store;
  let sent;
  let warned = false;
  const connect = () => (store ??= Promise.resolve(cloud?.()).catch(() => null));

  async function sentLog(target) {
    if (sent) return sent;
    let log = null;
    try { log = JSON.parse(await readFile(sentPath, 'utf8')); } catch { /* まだ無い・読めないときは作り直す */ }
    // 鍵を作り直すと保存先も変わるので、控えは保存先ごとに持つ
    const usable = log?.board === target.boardId && typeof log.done === 'object' && log.done !== null;
    return (sent ??= usable ? log : { board: target.boardId, done: {} });
  }

  /** まだクラウドに無い評価を送る。送れなくても評価は PC に残り、次の評価のあとや次の起動のときに送り直す。 */
  async function sync() {
    const target = await connect();
    if (!target) return;
    try {
      const log = await sentLog(target);
      for (const file of await readdir(storageDir).catch(() => [])) {
        const id = file.match(/^((?:[sdheb]\d{1,24}|[pr][0-9A-Za-z_]{1,32}))\.json$/)?.[1];
        const saved = id && await readSaved(id).catch(() => null);
        if (!saved || log.done[id] === saved.savedAt) continue;
        await target.putSaved(saved);
        log.done[id] = saved.savedAt;
        await writeFile(sentPath, JSON.stringify(log));
      }
      warned = false;
    } catch (error) {
      if (warned) return;
      warned = true;
      console.warn(error?.status === 401
        ? '[review] 評価をクラウドに保存できません（401）。firebase/database.rules.json を Firebase コンソールで公開し直してください。'
        : `[review] 評価をクラウドに保存できませんでした: ${error?.message ?? error}`);
    }
  }

  async function readSaved(id) {
    try {
      const saved = JSON.parse(await readFile(join(storageDir, id + '.json'), 'utf8'));
      // 点数（score）のない保存データは、採点を入れる前の形式。そのまま読めるようにしておく。
      if (saved.roomId !== id || !validTopics(saved.topics) || !Number.isFinite(Date.parse(saved.savedAt))
        || !saved.topics.every((t) => typeof t.aiComment === 'string' && t.aiComment.trim() && (!('score' in t) || validScore(t.score)))
        || ('facts' in saved && !validFacts(saved.facts))) throw new Error('invalid saved review');
      return saved;
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  async function run(id, topics, facts, address) {
    try {
      await mkdir(storageDir, { recursive: true });
      const saved = await buildReview({ id, topics, facts, address }, { generate, nearby });
      const target = join(storageDir, id + '.json');
      const temp = target + '.' + randomUUID() + '.tmp';
      try {
        await writeFile(temp, JSON.stringify(saved), { flag: 'wx' });
        await replace(temp, target);
      } finally {
        await rm(temp, { force: true });
      }
      await sync();
    } catch (error) {
      errors.set(id, describeProblem(error));
    } finally {
      running.delete(id);
    }
  }

  async function handle(req, res) {
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    const local = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host ?? '') && loopback.has(req.socket.remoteAddress);
    if (!local) return send(403, { error: '保存したPCのローカル版で開いてください。' });
    const url = new URL(req.url, 'http://localhost');
    const id = url.searchParams.get('id');
    const aliases = [...new Set(url.searchParams.getAll('alias'))].filter((alias) => alias !== id);
    if (![id, ...aliases].every(validId) || aliases.length > 32) return send(400, { error: '物件IDを確認してください。' });
    const enabled = Boolean(process.env.OPENAI_API_KEY);
    const load = async () => {
      const records = await Promise.all([id, ...aliases].map(readSaved));
      return records.filter(Boolean).sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0] ?? null;
    };
    const status = (saved) => ({ enabled, saved, busy: running.has(id), error: errors.get(id) ?? null });
    if (req.method === 'GET') {
      const wasBusy = running.has(id);
      const current = status(await load());
      return send(200, { ...current, busy: wasBusy || current.busy });
    }
    if (!enabled) return send(503, { error: 'ローカルのAPIキーの設定を確認してください。' });
    if (req.method !== 'POST' || !['http', 'https'].some((s) => req.headers.origin === s + '://' + req.headers.host)
      || !req.headers['content-type']?.startsWith('application/json')) return send(403, { error: '部屋の詳細画面から実行してください。' });
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 96000) return send(413, { error: '項目データが大きすぎます。' });
      chunks.push(chunk);
    }
    let data;
    try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return send(400, { error: '入力を読み取れません。' }); }
    if (!validTopics(data?.topics)) return send(400, { error: '10項目の根拠を確認してください。' });
    if (data.address !== undefined && (typeof data.address !== 'string' || !data.address || data.address.length > 200)) return send(400, { error: '住所を確認してください。' });
    if (!validFacts(data?.facts)) return send(400, { error: '評価に使う部屋の情報を確認してください。画面を再読み込みすると直ることがあります。' });
    const alreadyRunning = running.has(id);
    const saved = await load();
    // 別タブで同じ世代をすでに更新していた場合は、完成した結果を返す。
    if (!alreadyRunning && !running.has(id) && (saved?.savedAt ?? null) === data.previous) {
      running.add(id);
      errors.delete(id);
      void run(id, data.topics, data.facts, data.address);
    }
    send(running.has(id) ? 202 : 200, status(saved));
  }
  const install = (server) => {
    server.middlewares.use((req, res, next) => {
      if (req.url?.split('?')[0] !== '/api/favorite-review') return next();
      handle(req, res).catch(() => {
        if (res.headersSent) return res.end();
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: '保存済み評価を読み取れません。保存先を確認してください。' }));
      });
    });
    // 起動のたびに、送り残しの評価をクラウドに送る
    void sync();
  };
  // api.sync は、テストから送信を確かめるためのもの
  return { name: 'favorite-review-api', configureServer: install, configurePreviewServer: install, api: { sync } };
}
