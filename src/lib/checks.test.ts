import { describe, expect, it } from 'vitest';
import { createBoard } from './board';
import {
  CHECK_SECTIONS,
  CHECK_TOTAL,
  MEMO_MAX,
  checkKey,
  checkedCount,
  cleanValue,
  createCheckStore,
  hasContent,
  isChecked,
  measureOf,
  mergeChecks,
  parseCheck,
  textOf,
  type CheckDoc,
} from './checks';
import { KEY_A, URL_BASE, fakeDatabase } from './fake-db';

type Db = ReturnType<typeof fakeDatabase>;

/** localStorage のまね */
function memory(start: Record<string, string> = {}) {
  const data = { ...start };
  return { data, getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v) };
}

let clock = 1_800_000_000_000;

/** 端末を 1 台開く。保存は flush を呼んだときだけ行う */
async function open(db: Db, storage = memory()) {
  const client = await createBoard(URL_BASE, KEY_A, db.fetchFn);
  const initial = await client.load().then((s) => s.checks, () => null);
  const errors: string[] = [];
  const store = createCheckStore({ client, initial, storage, wait: 0, now: () => ++clock, onError: (m) => errors.push(m) });
  /** 30 秒ごとの読み直しのまね */
  const refresh = async () => store.adopt((await client.load()).checks);
  return { store, client, storage, errors, refresh };
}

describe('チェックリストの項目', () => {
  it('紙のチェックリストと同じ数の項目がある', () => {
    expect(CHECK_SECTIONS.map((s) => [s.no, s.items.length])).toEqual([['01', 14], ['02', 6], ['04', 12]]);
    expect(CHECK_TOTAL).toBe(32);
    // ID は重ならない
    expect(new Set(CHECK_SECTIONS.flatMap((s) => s.items.map(([id]) => id))).size).toBe(32);
  });

  it('項目ごとに、入れてよい値だけを受け付ける', () => {
    expect(cleanValue('a1', true)).toBe(true);
    expect(cleanValue('a1', 'yes')).toBeUndefined();
    expect(cleanValue('m_fridge_w', 65.25)).toBe(65.3);
    expect(cleanValue('m_fridge_w', null)).toBeNull();
    expect(cleanValue('m_fridge_w', -1)).toBeUndefined();
    expect(cleanValue('m_fridge_x', 60)).toBeUndefined();
    expect(cleanValue('memo_good', 'あ'.repeat(MEMO_MAX + 10))).toHaveLength(MEMO_MAX);
    expect(cleanValue('verdict', 'keep')).toBe('keep');
    expect(cleanValue('verdict', 'maybe')).toBeUndefined();
    expect(cleanValue('date', '2026-12-20')).toBe('2026-12-20');
    expect(cleanValue('date', '12/20')).toBeUndefined();
    expect(cleanValue('unknown', true)).toBeUndefined();
  });

  it('保存してあった内容から、知らない項目や壊れた値を捨てる', () => {
    expect(parseCheck(null)).toBeNull();
    expect(parseCheck({ name: 'x' })).toBeNull();
    expect(parseCheck({ name: '部屋', f: { a1: [true, 5], a2: ['x', 5], zz: [true, 5], a3: [true], memo_next: ['電話する', 9] } }))
      .toEqual({ name: '部屋', f: { a1: [true, 5], memo_next: ['電話する', 9] } });
  });

  it('項目ごとに、新しく変えたほうを残してまとめる', () => {
    const a: CheckDoc = { name: 'A', f: { a1: [true, 10], a2: [true, 10], memo_good: ['広い', 30] } };
    const b: CheckDoc = { name: 'B', f: { a1: [false, 20], b1: [true, 5], memo_good: ['明るい', 20] } };
    const merged = mergeChecks(a, b);
    expect(merged).toEqual({ name: 'A', f: { a1: [false, 20], a2: [true, 10], b1: [true, 5], memo_good: ['広い', 30] } });
    // どちらからまとめても同じ
    expect(mergeChecks(b, a).f).toEqual(merged.f);
    expect(checkedCount(merged)).toBe(2);
    expect(isChecked(merged, 'a1')).toBe(false);
    expect(textOf(merged, 'memo_good')).toBe('広い');
    expect(measureOf(merged, 'm_fridge_w')).toBeNull();
  });

  it('付けて外しただけのチェックは「入力なし」とする', () => {
    expect(hasContent(undefined)).toBe(false);
    expect(hasContent({ name: '', f: { a1: [false, 2], memo_good: ['', 3], m_fridge_w: [null, 4], verdict: ['', 5] } })).toBe(false);
    expect(hasContent({ name: '', f: { a1: [false, 2], date: ['2026-12-20', 3] } })).toBe(true);
  });

  it('ID が変わった部屋は、古い ID で保存してあるチェックを使う', () => {
    const docs = { old1: { name: '', f: {} } };
    expect(checkKey(docs, { id: 'new1', aliases: ['old0', 'old1'] })).toBe('old1');
    expect(checkKey(docs, { id: 'new2' })).toBe('new2');
  });
});

describe('内見チェックの保存と共有', () => {
  it('付けたチェックが、同じ鍵を持つもう 1 台に届く', async () => {
    const db = fakeDatabase();
    const mine = await open(db);
    mine.store.set('s1', 'テストの部屋 201', 'a1', true);
    mine.store.set('s1', 'テストの部屋 201', 'memo_good', '日当たりがいい');
    mine.store.set('s1', 'テストの部屋 201', 'm_fridge_w', 65);
    expect(mine.store.unsaved()).toEqual(['s1']);
    await mine.store.flush();
    expect(mine.store.unsaved()).toEqual([]);

    const partner = await open(db);
    const doc = partner.store.get().s1;
    expect(doc.name).toBe('テストの部屋 201');
    expect(isChecked(doc, 'a1')).toBe(true);
    expect(textOf(doc, 'memo_good')).toBe('日当たりがいい');
    expect(measureOf(doc, 'm_fridge_w')).toBe(65);
    // 取り込んだだけでは、保存し直さない
    expect(partner.store.unsaved()).toEqual([]);

    // パスは /boards/<32 桁>/checks/<24 桁> の形で、物件 ID もメモも読める形では残らない
    expect(db.writes()).toEqual([expect.stringMatching(/^PUT \/boards\/[0-9a-f]{32}\/checks\/[0-9a-f]{24}$/)]);
    expect(JSON.stringify(db.root)).not.toContain('日当たり');
    expect(JSON.stringify(db.root)).not.toContain('s1');
  });

  it('ふたりが同じ部屋の別の項目を同時に付けても、どちらも残る', async () => {
    const db = fakeDatabase();
    const mine = await open(db);
    const partner = await open(db);
    mine.store.set('s1', '部屋', 'a1', true);
    partner.store.set('s1', '部屋', 'b1', true);
    partner.store.set('s1', '部屋', 'verdict', 'keep');
    await mine.store.flush();
    await partner.store.flush();
    await mine.refresh();
    for (const device of [mine, partner]) {
      const doc = device.store.get().s1;
      expect([isChecked(doc, 'a1'), isChecked(doc, 'b1'), textOf(doc, 'verdict')]).toEqual([true, true, 'keep']);
    }
  });

  it('同じ項目は、あとから変えたほうが残る', async () => {
    const db = fakeDatabase();
    const mine = await open(db);
    const partner = await open(db);
    mine.store.set('s1', '部屋', 'a1', true);
    await mine.store.flush();
    await partner.refresh();
    partner.store.set('s1', '部屋', 'a1', false);
    await partner.store.flush();
    await mine.refresh();
    expect(isChecked(mine.store.get().s1, 'a1')).toBe(false);
    expect(mine.store.unsaved()).toEqual([]);
  });

  it('共有ボードに保存できなくても、この端末には残り、つながったら送り直す', async () => {
    const db = fakeDatabase();
    const storage = memory();
    const mine = await open(db, storage);
    // ルールを公開し直す前は、内見チェックの書き込みだけが拒否される
    db.deny = (_method, path) => path.includes('/checks/');
    mine.store.set('s1', '部屋', 'a1', true);
    await mine.store.flush();
    mine.store.set('s1', '部屋', 'a2', true);
    await mine.store.flush();
    // 知らせるのは 1 回だけ
    expect(mine.errors).toHaveLength(1);
    expect(mine.store.unsaved()).toEqual(['s1']);
    // 読み直しても（共有ボードには無くても）消えない
    await mine.refresh();
    expect(checkedCount(mine.store.get().s1)).toBe(2);

    // 画面を開き直しても、この端末の控えから戻る
    const again = await open(db, storage);
    expect(checkedCount(again.store.get().s1)).toBe(2);
    expect(again.store.unsaved()).toEqual(['s1']);

    db.deny = null;
    await again.store.flush();
    expect(again.store.unsaved()).toEqual([]);
    expect(checkedCount((await open(db)).store.get().s1)).toBe(2);
  });

  it('圏外で開いて入力した分も、つながったときに相手の入力とまとめる', async () => {
    const db = fakeDatabase();
    const partner = await open(db);
    partner.store.set('s1', '部屋', 'b1', true);
    await partner.store.flush();

    db.offline = true;
    const mine = await open(db);
    mine.store.set('s1', '部屋', 'a1', true);
    await mine.store.flush();
    expect(mine.store.unsaved()).toEqual(['s1']);
    db.offline = false;
    await mine.refresh();
    await mine.store.flush();
    const doc = (await open(db)).store.get().s1;
    expect([isChecked(doc, 'a1'), isChecked(doc, 'b1')]).toEqual([true, true]);
  });

  it('消したチェックは、もう 1 台からも消える', async () => {
    const db = fakeDatabase();
    const mine = await open(db);
    mine.store.set('s1', '部屋', 'a1', true);
    mine.store.set('s2', '別の部屋', 'a1', true);
    await mine.store.flush();
    const partner = await open(db);
    expect(Object.keys(partner.store.get()).sort()).toEqual(['s1', 's2']);

    mine.store.remove('s1');
    await new Promise((r) => setTimeout(r, 30));
    await partner.refresh();
    expect(Object.keys(partner.store.get())).toEqual(['s2']);
    expect(Object.keys((await open(db)).store.get())).toEqual(['s2']);
  });

  it('共有ボードを使っていない端末では、この端末にだけ保存する', () => {
    const storage = memory();
    const store = createCheckStore({ client: null, initial: null, storage, wait: 0 });
    let calls = 0;
    store.subscribe(() => calls++);
    store.set('s1', '部屋', 'a1', true);
    // 付けていないチェックを外す操作は、何も変えない
    store.set('s1', '部屋', 'a2', false);
    store.set('s1', '部屋', 'unknown', true);
    expect(calls).toBe(1);
    const reopened = createCheckStore({ client: null, initial: null, storage, wait: 0 });
    expect(isChecked(reopened.get().s1, 'a1')).toBe(true);
    reopened.remove('s1');
    expect(createCheckStore({ client: null, initial: null, storage, wait: 0 }).get()).toEqual({});
  });
});
