// 物件サイト（SUUMO・D-ROOM・ハウスメイト）へのアクセスをまとめる。
// - robots.txt の User-agent: * のルールを読み、禁止されたパスにはアクセスしない
// - リクエストの間隔を必ず空ける（既定 3 秒）
// - 拒否（403 / 429）されたら、回避せずにその場でやめる

const USER_AGENT = 'Mozilla/5.0 (compatible; personal-room-search/0.1; private use)';

export class BlockedError extends Error {}
/** ページが無い（募集終了など）。やり直しても変わらないので、再試行しない */
export class NotFoundError extends Error {}

/** robots.txt から User-agent: * の Allow / Disallow を取り出す */
export function parseRobots(txt) {
  const rules = [];
  let active = false;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'user-agent') {
      // 連続する User-agent 行は同じグループ
      active = lastWasAgent ? active || value === '*' : value === '*';
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (active && (key === 'allow' || key === 'disallow') && value) rules.push({ allow: key === 'allow', pattern: value });
  }
  return rules;
}

function patternToRegExp(pattern) {
  const anchored = pattern.endsWith('$');
  const body = (anchored ? pattern.slice(0, -1) : pattern)
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${body}${anchored ? '$' : ''}`);
}

/** パス（クエリ込み）が robots.txt で許可されているか。最長一致のルールを優先する。 */
export function isAllowed(rules, pathWithQuery) {
  let best = null;
  for (const rule of rules) {
    if (!patternToRegExp(rule.pattern).test(pathWithQuery)) continue;
    if (!best || rule.pattern.length > best.pattern.length || (rule.pattern.length === best.pattern.length && rule.allow)) best = rule;
  }
  return best ? best.allow : true;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createClient({ origin = 'https://suumo.jp', site = 'SUUMO', delayMs = 3000, retryDelayMs = 15000, log = () => {} } = {}) {
  let rules = null;
  let last = 0;
  let queue = Promise.resolve();

  /** 間隔を空けて 1 回読む。manual なら転送を追わずに、そのままの応答を返す */
  async function request(path, redirect = 'follow') {
    const wait = last + delayMs - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    const res = await fetch(origin + path, {
      headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'ja' },
      redirect,
      signal: AbortSignal.timeout(30000),
    });
    if (res.status === 403 || res.status === 429) {
      throw new BlockedError(`${site} にアクセスを拒否されました（HTTP ${res.status}）。取得を中止します。`);
    }
    return res;
  }

  async function raw(path) {
    const res = await request(path);
    if (res.status === 404 || res.status === 410) throw new NotFoundError(`HTTP ${res.status}: ${path}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${path}`);
    return res.text();
  }

  /** 転送を追わずに読む。→ { status, location, text }（text は 2xx のときだけ）。サーバーのエラー（5xx）は例外 */
  async function rawPeek(path) {
    const res = await request(path, 'manual');
    if (res.status >= 500) throw new Error(`HTTP ${res.status}: ${path}`);
    return { status: res.status, location: res.headers.get('location'), text: res.ok ? await res.text() : '' };
  }

  async function allowed(path) {
    if (!rules) {
      try {
        rules = parseRobots(await raw('/robots.txt'));
        log(`${site} の robots.txt を確認しました（ルール ${rules.length} 件）`);
      } catch (err) {
        // robots.txt を置いていないサイト（404）は、禁止されたパスが無いものとして扱う。ほかの失敗は、確認できないのでやめる
        if (!(err instanceof NotFoundError)) throw err;
        rules = [];
        log(`${site} には robots.txt がありません（禁止されたパスなし）`);
      }
    }
    if (!isAllowed(rules, path)) throw new Error(`robots.txt で禁止されているパスです: ${path}`);
  }

  // 通信エラーや一時的なサーバーエラーは、間を空けて 2 回までやり直す（拒否された場合はやり直さない）
  async function withRetry(path, once) {
    for (let attempt = 0; ; attempt++) {
      try {
        await allowed(path);
        return await once(path);
      } catch (err) {
        const final = err instanceof BlockedError || err instanceof NotFoundError || /robots\.txt/.test(err?.message ?? '');
        if (final || attempt >= 2) throw err;
        const waitMs = retryDelayMs * (attempt + 1);
        log(`取得に失敗しました（${err?.message ?? err}）。${Math.round(waitMs / 1000)} 秒後にやり直します。`);
        await sleep(waitMs);
      }
    }
  }

  // 同時に複数の依頼が来ても 1 件ずつ順番に処理する
  const enqueue = (path, once) => {
    const run = queue.then(() => withRetry(path, once));
    queue = run.catch(() => {});
    return run;
  };
  return {
    get: (path) => enqueue(path, raw),
    /** 転送を追わずに読む（募集が終わった物件のページが、別のページへ転送されるかを見るため）→ { status, location, text } */
    peek: (path) => enqueue(path, rawPeek),
  };
}
