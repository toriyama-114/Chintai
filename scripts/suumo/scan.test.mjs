import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { acquireLock } from '../lock.mjs';
import { applyScan, applyStructure, carryOver, keptScans, roomKey, sameScope, scanFeature } from './scan.mjs';

const room = (id, over = {}) => ({
  id,
  address: '東京都江戸川区中葛西3',
  floor: 2,
  rent: 120000,
  layoutLabel: '2LDK',
  area: 55.2,
  age: 10,
  ...over,
});
const property = (id, over = {}) => ({ ...room(id), source: 'suumo', features: ['bt', 'f2'], ...over });

describe('同じ部屋を見分けるキー', () => {
  it('一覧の部屋と保存済みの物件で同じ値になる（築年数が分からない部屋は 0 として扱う）', () => {
    expect(roomKey(room('s1'))).toBe(roomKey(property('s9')));
    expect(roomKey(room('s1', { age: null }))).toBe(roomKey(property('s9', { age: 0 })));
    expect(roomKey(room('s1'))).not.toBe(roomKey(room('s1', { rent: 121000 })));
  });
});

describe('設備の調査結果の反映', () => {
  it('ID が一致する部屋、または同じ部屋とみなせる部屋に設備を付ける', () => {
    const properties = [
      property('s1'),
      property('s2', { floor: 3 }), // 別の会社の掲載（ID 違い）が調査結果に出てくる
      property('s3', { floor: 4 }), // 調査結果に出てこない
      { ...property('d1', { floor: 5 }), source: 'droom', features: [] }, // SUUMO 以外は対象外
    ];
    const hits = { ids: new Set(['s1', 'd1']), keys: new Set([roomKey(room('s-other', { floor: 3 })), roomKey(room('x', { floor: 5 }))]) };
    expect(applyScan(properties, 'al', hits)).toBe(2);
    expect(properties.map((p) => p.features.includes('al'))).toEqual([true, true, false, false]);
    // 2 回反映しても重複しない
    applyScan(properties, 'al', hits);
    expect(properties[0].features).toEqual(['bt', 'f2', 'al']);
  });

  it('設備で絞り込んだ一覧を、エリアごとに最後のページまで読む', async () => {
    const pages = {
      A: [
        { buildings: 2, rooms: [room('s1'), room('s2', { floor: 3 })] },
        { buildings: 1, rooms: [room('s3', { floor: 4 })] },
      ],
      B: [{ buildings: 0, rooms: [] }],
    };
    const asked = [];
    const client = { get: async (path) => path };
    const buildListPath = (area, config, page) => {
      asked.push([area.name, config.features.join('+'), page]);
      return JSON.stringify({ area: area.name, page });
    };
    // parseList の代わりに、ページの内容をそのまま返す一覧を使う
    const hits = await scanFeature({
      client: { get: async (path) => client.get(path) },
      areas: [{ name: 'A' }, { name: 'B' }],
      config: { features: ['bt'] },
      feature: 'al',
      buildListPath,
      pageLimit: 10,
      pageSize: 2,
      parse: (path) => {
        const { area, page } = JSON.parse(path);
        return pages[area][page - 1];
      },
    });
    expect(asked).toEqual([
      ['A', 'bt+al', 1],
      ['A', 'bt+al', 2],
      ['B', 'bt+al', 1],
    ]);
    expect([...hits.ids]).toEqual(['s1', 's2', 's3']);
    expect(hits.pages).toBe(3);
  });

  it('ページ数の上限に達したら、調べ終えたことにしない', async () => {
    const full = { buildings: 2, rooms: [room('s1')] };
    await expect(
      scanFeature({
        client: { get: async () => '' },
        areas: [{ name: 'A' }],
        config: {},
        feature: 'al',
        buildListPath: () => '',
        pageLimit: 3,
        pageSize: 2,
        parse: () => full,
      }),
    ).rejects.toThrow(/最後まで調べられません/);
  });
});

describe('前回のデータからの引き継ぎ', () => {
  it('同じ部屋なら、調べた設備・構造と印を引き継ぐ。階や敷金から計算する条件は引き継がない', () => {
    const kept = carryOver([
      property('s1', { features: ['bt', 'f2', 'nodep', 'al', 'pet'] }),
      property('s2', { floor: 3, features: ['bt', 'wash'], fx: true, structure: '鉄筋系' }),
      { ...property('d1', { floor: 9 }), source: 'droom', features: ['al'] },
    ]);
    expect(kept(room('s1'))).toEqual({ features: ['bt', 'al', 'pet'], fx: undefined, structure: null });
    // ID が変わっても、同じ部屋なら引き継ぐ
    expect(kept(room('s-new-id', { floor: 3 }))).toEqual({ features: ['bt', 'wash'], fx: true, structure: '鉄筋系' });
    // 初めて見る部屋・SUUMO 以外の部屋は引き継がない
    expect(kept(room('s-brand-new', { floor: 7 }))).toBeNull();
    expect(kept(room('d1', { floor: 9 }))).toBeNull();
  });

  it('調べる対象から外した設備は、調べ済みでも選択肢に残さない', () => {
    const previous = { share: '2026-12-01T00:00:00.000Z', wash: '2026-12-01T01:00:00.000Z', sink: '2026-12-01T02:00:00.000Z' };
    expect(keptScans(previous, ['wash', 'sink', 'al'])).toEqual({ wash: previous.wash, sink: previous.sink });
    expect(keptScans(previous, [])).toEqual({});
    expect(keptScans(undefined, ['wash'])).toEqual({});
  });

  it('条件やエリアが変わったら、引き継がない', () => {
    const previous = { conditions: { rentMax: 25, features: ['bt'] }, areas: [{ name: '中央区' }, { name: '江戸川区' }] };
    expect(sameScope(previous, { rentMax: 25, features: ['bt'] }, ['中央区', '江戸川区'])).toBe(true);
    expect(sameScope(previous, { rentMax: 30, features: ['bt'] }, ['中央区', '江戸川区'])).toBe(false);
    expect(sameScope(previous, { rentMax: 25, features: ['bt'] }, ['中央区'])).toBe(false);
    expect(sameScope(null, { rentMax: 25 }, [])).toBe(false);
  });
});

describe('取得の重複を防ぐロック', () => {
  it('動いているプロセスがロックを持っている間は取れず、持ち主がいなければ取り直せる', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lock-test-'));
    const path = join(dir, '.fetch.lock');
    try {
      // 別の（動いている）プロセスが持っている → 待たずに失敗
      await writeFile(path, JSON.stringify({ pid: process.ppid }));
      await expect(acquireLock(path)).rejects.toThrow(/別の取得が実行中/);

      // 持ち主のプロセスがもういない → 取り直せる
      await writeFile(path, JSON.stringify({ pid: 2 ** 30 }));
      const release = await acquireLock(path);
      expect(JSON.parse(await readFile(path, 'utf8')).pid).toBe(process.pid);
      await release();
      await expect(readFile(path, 'utf8')).rejects.toThrow();

      // 壊れたロックファイルも取り直せる
      await writeFile(path, 'not json');
      await (await acquireLock(path))();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('構造の調査', () => {
  it('一覧に出てきた部屋に構造を付ける。詳細ページで分かっている構造は残す', () => {
    const base = { address: 'x', floor: 1, rent: 1, layoutLabel: '1K', area: 20, age: 1, features: [] };
    const properties = [
      { ...base, id: 's1', structure: null },
      { ...base, id: 's2', address: 'y', structure: '鉄骨鉄筋' },
      { ...base, id: 's3', address: 'z', structure: null },
    ];
    expect(applyStructure(properties, '鉄筋系', { ids: new Set(['s1', 's2']), keys: new Set() })).toBe(2);
    expect(properties.map((p) => p.structure)).toEqual(['鉄筋系', '鉄骨鉄筋', null]);

    // 別の掲載（同じ部屋・別の ID）で付いた構造より、その部屋の ID が出てきた区分を優先する
    const z = [{ ...base, id: 's3', address: 'z', structure: null }];
    const sameRoom = new Set([roomKey(z[0])]);
    applyStructure(z, '鉄筋系', { ids: new Set(), keys: sameRoom });
    applyStructure(z, '鉄骨系', { ids: new Set(), keys: sameRoom });
    expect(z[0].structure).toBe('鉄筋系');
    applyStructure(z, '木造', { ids: new Set(['s3']), keys: new Set() });
    expect(z[0].structure).toBe('木造');
    // 「その他」は、具体的な構造が分かっている部屋には付けない。逆に、具体的な構造は「その他」を置き換える
    applyStructure(z, 'ブロック・その他', { ids: new Set(['s3']), keys: new Set() });
    expect(z[0].structure).toBe('木造');
    z[0].structure = 'ブロック・その他';
    applyStructure(z, '鉄骨系', { ids: new Set(), keys: sameRoom });
    expect(z[0].structure).toBe('鉄骨系');
  });
});
