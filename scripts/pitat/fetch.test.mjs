import { beforeEach, describe, expect, it, vi } from 'vitest';

// ファイルと通信を差し替えて、取得の流れ全体（駅の表 → 検索 → 最寄り駅・重複の除外 → 詳細 → 保存）を確かめる
const state = vi.hoisted(() => ({ files: new Map(), pages: new Map(), seen: [], log: [] }));
const key = (path) => String(path).replace(/\\/g, '/').split('/').pop();

vi.mock('node:fs/promises', () => ({
  mkdir: async () => {},
  readFile: async (path) => {
    if (!state.files.has(key(path))) throw new Error('ENOENT');
    return state.files.get(key(path));
  },
  writeFile: async (path, body) => {
    state.files.set(key(path), body);
  },
}));

vi.mock('../suumo/client.mjs', async (original) => {
  const real = await original();
  return {
    ...real,
    createClient: () => ({
      get: async (path) => {
        state.seen.push(path);
        const body = state.pages.get(path);
        if (body instanceof Error) throw body;
        if (body == null) throw new real.NotFoundError(`HTTP 404: ${path}`);
        return body;
      },
    }),
  };
});

const { buildPitatListPath, fetchPitat } = await import('./fetch.mjs');
const { building, detailPage, item, linesPage, listPage, stationsPage } = await import('./fixtures.mjs');

const config = { rentMax: 20, layouts: ['2LDK'], areaMin: 30, pitatDetailsPerRun: 10 };
const areas = [{ name: '目黒区' }];
const near = '東急目黒線 「不動前駅」 徒歩6分 / JR山手線 「目黒駅」 徒歩12分';
const far = 'JR山手線 「目黒駅」 徒歩4分 / 東急目黒線 「不動前駅」 徒歩9分';

beforeEach(() => {
  state.files.clear();
  state.pages.clear();
  state.seen.length = 0;
  state.log = [];
  state.pages.set('/rent/railroad/0/13', linesPage([['327', '東急目黒線'], ['172', 'JR山手線']]));
  state.pages.set('/rent/railroad/0/13/327', stationsPage('327', [['100', '不動前']]));
  state.pages.set('/rent/railroad/0/13/172', stationsPage('172', [['200', '目黒']]));
  state.pages.set(
    buildPitatListPath({ code: '327/100' }, config, 1),
    listPage([
      // 1: 新しい部屋 / 2: ほかのサイトにある部屋（3 階） / 3: 最寄り駅が目黒 / 4: 賃料が条件の外
      building([item({ code: '1' }), item({ code: '2', floor: '3階' })], { access: near }),
      building([item({ code: '3' })], { name: '架空ハイツ', access: far }),
      building([item({ code: '4', rent: '21' })], { name: '架空コート', access: near }),
    ]),
  );
  state.pages.set('/rentDetail/1.html', detailPage());
});

const run = (over = {}) =>
  fetchPitat({ config, stations: ['不動前', '架空駅'], areas, firstSeenOf: () => '2026-12-08', isListed: (room) => room.floor === 3, log: (line) => state.log.push(line), ...over });

describe('ピタットハウスの取得', () => {
  it('駅の表を作って検索し、最寄り駅が挙げた駅で、ほかのサイトに無い部屋だけを取り込む', async () => {
    const out = await run();
    expect(out.map((p) => p.id)).toEqual(['p1']);
    expect(out[0]).toMatchObject({ source: 'pitat', ward: '目黒区', twoOk: true, firstSeen: '2026-12-08', access: [{ station: '不動前' }, { station: '目黒' }] });
    // 最寄り駅が別の部屋の詳細は読まない
    expect(state.seen).toEqual(['/rent/railroad/0/13', '/rent/railroad/0/13/327', '/rent/railroad/0/13/172', buildPitatListPath({ code: '327/100' }, config, 1), '/rentDetail/1.html']);
    expect(JSON.parse(state.files.get('pitat-stations.json')).stations).toHaveLength(2);
    expect(Object.keys(JSON.parse(state.files.get('pitat-details.json')).details)).toEqual(['p1']);
    const log = state.log.join(' ');
    expect(log).toContain('駅の一覧に無い駅は取得しません: 架空駅');
    expect(log).toContain('ほかのサイトにもある 1 部屋');
    expect(log).toContain('最寄り駅が別の駅の 1 件');
  });

  it('2 回目は保存した駅の表と詳細を使い回す', async () => {
    await run();
    state.seen.length = 0;
    const out = await run({ known: new Set(['p1']) });
    expect(out.map((p) => p.id)).toEqual(['p1']);
    expect(state.seen).toEqual([buildPitatListPath({ code: '327/100' }, config, 1)]);
  });

  it('駅が無ければ、何も読まない', async () => {
    expect(await run({ stations: [] })).toEqual([]);
    expect(state.seen).toEqual([]);
  });
});
