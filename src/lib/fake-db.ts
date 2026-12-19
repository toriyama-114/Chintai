// テスト用: Firebase Realtime Database の REST API のうち、使っている部分（GET と PUT）だけをまねた保存先。
// firebase/database.rules.json と同じ形のチェックも行い、ルールで拒否される書き込みは 401 を返す。

type Init = { method?: string; body?: string; keepalive?: boolean };

export function fakeDatabase() {
  const root: Record<string, unknown> = {};
  const requests: string[] = [];
  const db = {
    root,
    /** 受け取ったリクエスト（"PUT /boards/…" の形） */
    requests,
    /** true の間は通信エラーにする（圏外のまね） */
    offline: false,
    /** true を返したリクエストは 401 にする（ルールが古いまま、などのまね） */
    deny: null as ((method: string, path: string) => boolean) | null,
    /** リクエストごとに呼ばれる。返した Promise が終わるまで応答を遅らせる */
    delay: null as ((method: string, path: string) => Promise<void> | void) | null,
    writes: () => requests.filter((r) => r.startsWith('PUT ')),
    fetchFn,
  };

  const walk = (path: string[], create: boolean) => {
    let node = root as Record<string, unknown>;
    for (const part of path) {
      if (typeof node[part] !== 'object' || node[part] === null) {
        if (!create) return null;
        node[part] = {};
      }
      node = node[part] as Record<string, unknown>;
    }
    return node;
  };

  /** database.rules.json と同じ判定 */
  const allowed = (path: string[], value: unknown): boolean => {
    const [top, board, kind, child, ...rest] = path;
    if ((top !== 'boards' && top !== 'reviews') || !/^[0-9a-f]{32}$/.test(board ?? '') || rest.length) return false;
    if (value === null) return true;
    const str = (max: number) => typeof value === 'string' && value.length < max;
    // AI評価の保存先（/reviews/…）
    if (top === 'reviews') return kind === 'saved' && /^[0-9a-f]{24}$/.test(child ?? '') && str(100000);
    if (kind === 'favs' || kind === 'visits') return /^[0-9a-f]{24}$/.test(child ?? '') && str(400);
    if (kind === 'checks') return /^[0-9a-f]{24}$/.test(child ?? '') && str(20000);
    if (kind === 'cond') return child === undefined && str(4000);
    if (kind === 'hist' || kind === 'saved') return /^[0-9a-z]{20}$/.test(child ?? '') && str(4000);
    return false;
  };

  async function fetchFn(url: string, init?: Init) {
    const path = new URL(url).pathname.replace(/\.json$/, '').split('/').filter(Boolean);
    const method = init?.method ?? 'GET';
    const label = `/${path.join('/')}`;
    requests.push(`${method} ${label}`);
    if (db.offline) throw new TypeError('Failed to fetch');
    await db.delay?.(method, label);
    if (db.offline) throw new TypeError('Failed to fetch');
    const last = path[path.length - 1];
    const parentPath = path.slice(0, -1);
    if (method === 'PUT') {
      const value: unknown = JSON.parse(init?.body ?? 'null');
      if (db.deny?.(method, label) || !allowed(path, value)) {
        return { ok: false, status: 401, json: async () => ({ error: 'Permission denied' }) };
      }
      const parent = walk(parentPath, value !== null);
      if (parent) {
        if (value === null) delete parent[last];
        else parent[last] = value;
      }
      return { ok: true, status: 200, json: async () => value };
    }
    const parent = walk(parentPath, false);
    // 読んだ時点の内容を返す（あとからの書き込みが混ざらないように写しを取る）
    const snapshot: unknown = JSON.parse(JSON.stringify(parent?.[last] ?? null));
    return { ok: true, status: 200, json: async () => snapshot };
  }

  return db;
}

export const KEY_A = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
export const KEY_B = 'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8';
export const URL_BASE = 'https://example.test';
