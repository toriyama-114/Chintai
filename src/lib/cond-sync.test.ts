import { describe, expect, it } from 'vitest';
import { createBoard, type BoardClient } from './board';
import { BURST_MS, MAX_HISTORY, createCondSync, mergeQuery, type CondSync } from './cond-sync';
import { fromParams, toParams } from './conditions';
import { KEY_A, URL_BASE, fakeDatabase } from './fake-db';

const canon = (query: string) => toParams(fromParams(new URLSearchParams(query))).toString();
const q = (params: Record<string, string>) => canon(new URLSearchParams(params).toString());

type Db = ReturnType<typeof fakeDatabase>;

/** 1 台の端末のまね。画面の条件（cond）と、共有ボードとの同期を持つ。 */
interface Device {
  cond: string;
  /** 画面の条件が差し替えられた理由の記録 */
  adopted: string[];
  sync: CondSync;
  client: BoardClient;
  /** 画面で条件を変える */
  edit(params: Record<string, string | null>): void;
  /** 条件を変えて、保存が終わるまで待つ */
  change(params: Record<string, string | null>): Promise<void>;
}

let clock = 1_800_000_000_000;
const tick = (ms: number) => {
  clock += ms;
};

/**
 * 端末を 1 台、リンクから開く。
 * - link: 条件の付いたリンクで開いた場合の条件
 * - localCopy: 以前この端末で見ていた条件の控え
 */
async function open(db: Db, o: { link?: string; localCopy?: string } = {}): Promise<Device> {
  const client = await createBoard(URL_BASE, KEY_A, db.fetchFn);
  const initial = await client.load().catch(() => null);
  const start = canon(o.link ?? (initial ? (initial.cond ?? '') : (o.localCopy ?? '')));
  const device: Device = {
    cond: start,
    adopted: [],
    client,
    sync: createCondSync({
      client,
      initial,
      start,
      pinned: o.link !== undefined,
      canon,
      onAdopt: (query, why) => {
        device.cond = query;
        device.adopted.push(why);
      },
      now: () => clock,
    }),
    edit(params) {
      const next = new URLSearchParams(device.cond);
      for (const [k, v] of Object.entries(params)) {
        if (v === null) next.delete(k);
        else next.set(k, v);
      }
      device.cond = canon(next.toString());
      device.sync.setLocal(device.cond);
    },
    async change(params) {
      device.edit(params);
      await device.sync.save();
    },
  };
  return device;
}

const boardCond = async (db: Db) => (await (await createBoard(URL_BASE, KEY_A, db.fetchFn)).load()).cond;
const boardHist = async (db: Db) => (await (await createBoard(URL_BASE, KEY_A, db.fetchFn)).load()).hist.map((e) => e.q);

describe('テストの前提', () => {
  it('テストで使う条件の値は、どれもこのデータで有効（黙って捨てられていない）', () => {
    const all = { ar: '江戸川区', rh: '18', ly: '2k.2dk.2ldk.1ldk', wk: '10', age: '10', bt: 'a.m', two: '0', f: 'bt.pet', so: 'newer' };
    expect([...new URLSearchParams(q(all))].sort()).toEqual(Object.entries(all).sort());
  });
});

describe('条件のマージ', () => {
  it('自分が変えた項目だけを、相手の最新の条件にのせる', () => {
    const base = 'ly=2ldk&wk=20';
    const local = 'ly=2ldk&wk=10'; // 徒歩だけ変えた
    const remote = 'rh=18&ly=2ldk&wk=20&bt=m'; // 相手は賃料と建物を足していた
    expect(mergeQuery(base, local, remote)).toBe('rh=18&ly=2ldk&wk=10&bt=m');
  });

  it('何も変えていなければ、相手の条件がそのまま残る', () => {
    expect(mergeQuery('', '', 'rh=18&ly=2ldk')).toBe('rh=18&ly=2ldk');
    expect(mergeQuery('rh=20', 'rh=20', 'rh=18&ly=2ldk')).toBe('rh=18&ly=2ldk');
  });

  it('複数選べる項目は、足した値・外した値の単位で反映する', () => {
    // 自分は 2K を外して 1LDK を足した。相手は 3LDK を足していた
    expect(mergeQuery('ly=2k.2dk.2ldk', 'ly=2dk.2ldk.1ldk', 'ly=2k.2dk.2ldk.3ldk')).toBe('ly=2dk.2ldk.3ldk.1ldk');
    // ふたりが同じ値を足しても重複しない
    expect(mergeQuery('f=bt', 'f=bt.pet', 'f=bt.pet.al')).toBe('f=bt.pet.al');
    // 全部外したら、相手が足した分だけ残る
    expect(mergeQuery('ar=A.B', '', 'ar=A.B.C')).toBe('ar=C');
  });

  it('項目を外したことも反映される', () => {
    expect(mergeQuery('rh=18&wk=10', 'wk=10', 'rh=18&wk=10&age=10')).toBe('wk=10&age=10');
  });

  it('同じ項目をふたりが変えたら、あとから保存する自分の値になる', () => {
    expect(mergeQuery('rh=18', 'rh=20', 'rh=16')).toBe('rh=20');
  });

  it('「二人入居」のスイッチのように、既定値がオンの項目も正しく扱う', () => {
    // 自分がオフにした
    expect(mergeQuery('', 'two=0', 'rh=18')).toBe('rh=18&two=0');
    // 相手がオフにしていて、自分は触っていない
    expect(mergeQuery('', 'wk=10', 'two=0')).toBe('wk=10&two=0');
    // 自分がオンに戻した
    expect(mergeQuery('two=0', '', 'rh=18&two=0')).toBe('rh=18');
  });
});

describe('検索条件の共有: 相手が開いても条件は消えない', () => {
  it('リンクを開いただけでは、ボードに何も書き込まない', async () => {
    const db = fakeDatabase();
    const me = await open(db);
    await me.change({ ly: '2k.2dk.2ldk', wk: '20', bt: 'a.m', so: 'newer' });
    const before = JSON.stringify(db.root);
    const writes = db.writes().length;

    // 彼女がはじめて開く → 同じ条件が表示される
    const partner = await open(db);
    expect(partner.cond).toBe(q({ ly: '2k.2dk.2ldk', wk: '20', bt: 'a.m', so: 'newer' }));

    // 開いたまま読み直しが何度走っても、ページを離れても、書き込みは起きない
    await partner.sync.refresh();
    await partner.sync.refresh();
    await partner.sync.save();
    partner.sync.flush();
    await partner.sync.history();
    expect(db.writes().length).toBe(writes);
    expect(JSON.stringify(db.root)).toBe(before);
    expect(partner.adopted).toEqual([]);
  });

  it('相手が 1 つ変えても、ほかの条件はそのまま残る', async () => {
    const db = fakeDatabase();
    const me = await open(db);
    await me.change({ ly: '2k.2dk.2ldk', wk: '20', bt: 'a.m', so: 'newer' });

    const partner = await open(db);
    await partner.change({ rh: '18' });
    expect(await boardCond(db)).toBe(q({ rh: '18', ly: '2k.2dk.2ldk', wk: '20', bt: 'a.m', so: 'newer' }));

    // 自分の画面にも、読み直しで反映される
    await me.sync.refresh();
    expect(me.cond).toBe(q({ rh: '18', ly: '2k.2dk.2ldk', wk: '20', bt: 'a.m', so: 'newer' }));
    expect(me.adopted).toEqual(['remote']);
  });

  it('開きっぱなしの古い画面から 1 つ変えても、その間の相手の変更を消さない', async () => {
    const db = fakeDatabase();
    const me = await open(db);
    await me.change({ ly: '2ldk', wk: '20' });

    // 彼女が開いて、そのまま画面を放置（読み直しも止まっている）
    const partner = await open(db);

    // その間に自分が条件を大きく変える
    await me.change({ rh: '20', ar: '江戸川区', wk: '10', f: 'bt.pet' });

    // 彼女が古い画面のまま「2DK」を足す
    await partner.change({ ly: '2ldk.2dk' });

    const expected = q({ ar: '江戸川区', rh: '20', ly: '2ldk.2dk', wk: '10', f: 'bt.pet' });
    expect(await boardCond(db)).toBe(expected);
    // 彼女の画面も、合わせた結果に差し替わる
    expect(partner.cond).toBe(expected);
    expect(partner.adopted).toEqual(['merged']);
  });

  it('電波が悪くて最新を読めないまま開いても、相手の条件を上書きしない', async () => {
    const db = fakeDatabase();
    const me = await open(db);
    await me.change({ rh: '18', ly: '2ldk', wk: '10', bt: 'm' });
    const writes = db.writes().length;

    // 彼女がはじめての端末で、圏外のまま開く → 何も読めず、条件なしの画面になる
    db.offline = true;
    const partner = await open(db);
    expect(partner.cond).toBe('');
    expect(partner.sync.synced).toBe(false);

    // 圏外のまま 1 つ変える → 保存は失敗し、ボードには何も書かれない
    partner.edit({ age: '10' });
    await expect(partner.sync.save()).rejects.toThrow();
    partner.sync.flush();
    expect(db.writes().length).toBe(writes);

    // 電波が戻る → 相手の条件の上に、自分が変えた 1 項目だけがのる
    db.offline = false;
    await partner.sync.refresh();
    await partner.sync.save();
    const expected = q({ rh: '18', ly: '2ldk', wk: '10', age: '10', bt: 'm' });
    expect(await boardCond(db)).toBe(expected);
    expect(partner.cond).toBe(expected);
  });

  it('圏外で開き、何も変えずに電波が戻ったら、ボードの条件が表示される（書き込みはしない）', async () => {
    const db = fakeDatabase();
    const me = await open(db);
    await me.change({ rh: '18', ly: '2ldk' });
    const writes = db.writes().length;

    db.offline = true;
    // 以前この端末で見ていた古い条件の控えがある
    const partner = await open(db, { localCopy: 'rh=30' });
    expect(partner.cond).toBe('rh=30');

    db.offline = false;
    await partner.sync.refresh();
    expect(partner.cond).toBe(q({ rh: '18', ly: '2ldk' }));
    expect(db.writes().length).toBe(writes);
  });

  it('古い条件の控えから始めて 1 つ変えても、変えた項目だけが反映される', async () => {
    const db = fakeDatabase();
    const me = await open(db);
    await me.change({ rh: '18', ly: '2ldk', wk: '10' });

    db.offline = true;
    const partner = await open(db, { localCopy: 'rh=30&ly=1ldk' });
    partner.edit({ bt: 'm' });
    await expect(partner.sync.save()).rejects.toThrow();

    db.offline = false;
    await partner.sync.save();
    // 控えにあった古い賃料・間取りは、ボードに書き戻されない
    expect(await boardCond(db)).toBe(q({ rh: '18', ly: '2ldk', wk: '10', bt: 'm' }));
  });

  it('条件の付いた古いリンクで開いても、ボードの条件は変わらない。1 つ変えたら、その項目だけが反映される', async () => {
    const db = fakeDatabase();
    const me = await open(db);
    await me.change({ rh: '18', ly: '2ldk', wk: '10' });
    const writes = db.writes().length;

    // 以前 LINE で送られた、古い条件の付いたリンクで開く
    const partner = await open(db, { link: 'rh=30&ly=1ldk&age=5' });
    expect(partner.cond).toBe(q({ rh: '30', ly: '1ldk', age: '5' }));
    // 読み直しが走っても、リンクの条件を表示したまま。ボードにも書かない
    await partner.sync.refresh();
    partner.sync.flush();
    expect(partner.cond).toBe(q({ rh: '30', ly: '1ldk', age: '5' }));
    expect(db.writes().length).toBe(writes);

    // そこから 1 つ変える → ボードの条件に、その 1 項目だけがのる
    await partner.change({ bt: 'm' });
    const expected = q({ rh: '18', ly: '2ldk', wk: '10', bt: 'm' });
    expect(await boardCond(db)).toBe(expected);
    expect(partner.cond).toBe(expected);
  });

  it('ふたりが同時に別の項目を変えても、どちらも残る', async () => {
    const db = fakeDatabase();
    const me = await open(db);
    await me.change({ ly: '2ldk' });
    const partner = await open(db);

    await me.change({ rh: '18' });
    await partner.change({ wk: '10' });
    await me.change({ f: 'bt' });
    await partner.change({ f: 'pet' });
    await me.sync.refresh();

    const expected = q({ rh: '18', ly: '2ldk', wk: '10', f: 'bt.pet' });
    expect(await boardCond(db)).toBe(expected);
    expect(me.cond).toBe(expected);
    expect(partner.cond).toBe(expected);
  });

  it('ふたりが同じ項目を変えたら、あとから保存したほうになる（前の値は履歴に残る）', async () => {
    const db = fakeDatabase();
    const me = await open(db);
    await me.change({ rh: '20' });
    const partner = await open(db);

    await me.change({ rh: '18' });
    tick(1000);
    await partner.change({ rh: '16' });
    expect(await boardCond(db)).toBe('rh=16');
    expect(await boardHist(db)).toEqual(['rh=16', 'rh=18']);
  });

  it('保存している最中に相手の変更が読み込まれても、古い内容に巻き戻らない', async () => {
    const db = fakeDatabase();
    const me = await open(db);
    await me.change({ ly: '2ldk' });

    // 読み直しの応答だけを遅らせる
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    let held = false;
    db.delay = (method) => {
      if (method === 'GET' && !held) {
        held = true;
        return gate;
      }
    };
    const stale = me.sync.refresh(); // この読み直しは、次の保存より前の内容を持って遅れて返ってくる
    await Promise.resolve();
    await me.change({ rh: '18' });
    release();
    await stale;

    expect(me.cond).toBe(q({ rh: '18', ly: '2ldk' }));
    expect(me.adopted).toEqual([]);
    expect(await boardCond(db)).toBe(q({ rh: '18', ly: '2ldk' }));
  });

  it('保存している間にさらに条件を変えても、あとの変更まで保存される', async () => {
    const db = fakeDatabase();
    const me = await open(db);
    await me.change({ ly: '2ldk' });
    const partner = await open(db);
    await partner.change({ bt: 'm' });

    me.edit({ rh: '18' });
    const saving = me.sync.save();
    me.edit({ wk: '10' }); // 保存の途中でもう 1 つ変える
    await saving;
    await me.sync.save();

    const expected = q({ rh: '18', ly: '2ldk', wk: '10', bt: 'm' });
    expect(await boardCond(db)).toBe(expected);
    expect(me.cond).toBe(expected);
  });

  it('ページを離れる直前の変更も、相手の条件を残したまま保存される', async () => {
    const db = fakeDatabase();
    const me = await open(db);
    await me.change({ rh: '18', ly: '2ldk' });
    const partner = await open(db);

    partner.edit({ wk: '10' });
    partner.sync.flush(); // 保存を待たずにページを閉じる
    await new Promise((r) => setTimeout(r, 20));
    expect(await boardCond(db)).toBe(q({ rh: '18', ly: '2ldk', wk: '10' }));
    expect(partner.sync.dirty).toBe(false);
  });

  it('「すべて解除」されても、履歴から前の条件に戻せる', async () => {
    const db = fakeDatabase();
    const me = await open(db);
    await me.change({ rh: '18', ly: '2k.2dk.2ldk', wk: '20', bt: 'a.m' });
    const mine = me.cond;

    tick(60_000);
    const partner = await open(db);
    await partner.change({ rh: null, ly: null, wk: null, bt: null }); // すべて解除
    expect(await boardCond(db)).toBe('');

    // どちらの端末からも履歴が見え、前の条件に戻せる
    await me.sync.refresh();
    expect(me.cond).toBe('');
    const history = await me.sync.history();
    expect(history.map((e) => e.q)).toEqual(['', mine]);

    tick(60_000);
    me.cond = canon(history[1].q);
    me.sync.setLocal(me.cond);
    await me.sync.save();
    expect(await boardCond(db)).toBe(mine);
    await partner.sync.refresh();
    expect(partner.cond).toBe(mine);
  });
});

describe('条件の履歴', () => {
  it('続けて変えている間は 1 件にまとまり、時間が空くと新しい 1 件になる', async () => {
    const db = fakeDatabase();
    const me = await open(db);
    await me.change({ rh: '20' });
    tick(2000);
    await me.change({ rh: '18' });
    tick(2000);
    await me.change({ ly: '2ldk' });
    expect(await boardHist(db)).toEqual([q({ rh: '18', ly: '2ldk' })]);

    tick(BURST_MS + 1);
    await me.change({ wk: '10' });
    expect(await boardHist(db)).toEqual([q({ rh: '18', ly: '2ldk', wk: '10' }), q({ rh: '18', ly: '2ldk' })]);
  });

  it('条件を足した直後に「すべて解除」しても、解除する直前の状態が残る', async () => {
    const db = fakeDatabase();
    const me = await open(db);
    await me.change({ rh: '18', ly: '2ldk' });
    tick(BURST_MS + 1);
    const partner = await open(db);
    await partner.change({ wk: '10' });
    tick(3000);
    await partner.change({ f: 'bt' });
    tick(3000);
    await partner.change({ rh: null, ly: null, wk: null, f: null }); // 数秒後にすべて解除
    expect(await boardHist(db)).toEqual(['', q({ rh: '18', ly: '2ldk', wk: '10', f: 'bt' }), q({ rh: '18', ly: '2ldk' })]);
  });

  it('相手の保存が間に入ったら、まとめずに別の 1 件にする', async () => {
    const db = fakeDatabase();
    const me = await open(db);
    await me.change({ rh: '20' });
    const partner = await open(db);
    tick(1000);
    await partner.change({ ly: '2ldk' });
    tick(1000);
    await me.change({ rh: '18' });
    expect(await boardHist(db)).toEqual([q({ rh: '18', ly: '2ldk' }), q({ rh: '20', ly: '2ldk' }), 'rh=20']);
  });

  it('履歴の仕組みが入る前に保存された条件も、上書きの前に履歴へ写す', async () => {
    const db = fakeDatabase();
    // 古い版のアプリは、条件だけを書いて履歴を書かない
    const old = await createBoard(URL_BASE, KEY_A, db.fetchFn);
    await old.saveCond('ly=2k.2dk.2ldk&wk=20&bt=a.m&so=newer', clock - 3_600_000);

    const me = await open(db);
    // 履歴の画面には、いまの条件が 1 件として見える
    expect((await me.sync.history()).map((e) => [e.q, e.at])).toEqual([[q({ ly: '2k.2dk.2ldk', wk: '20', bt: 'a.m', so: 'newer' }), clock - 3_600_000]]);

    await me.change({ rh: '18' });
    const state = await me.client.load();
    expect(state.hist.map((e) => e.q)).toEqual([q({ rh: '18', ly: '2k.2dk.2ldk', wk: '20', bt: 'a.m', so: 'newer' }), q({ ly: '2k.2dk.2ldk', wk: '20', bt: 'a.m', so: 'newer' })]);
    expect(state.hist[1].at).toBe(clock - 3_600_000);

    // 古い版のアプリがまた条件だけを上書きしても、次の保存で履歴に写る
    tick(BURST_MS + 1);
    await old.saveCond('rh=30', clock);
    tick(1000);
    await me.sync.refresh();
    await me.change({ wk: '5' });
    expect(await boardHist(db)).toEqual([
      q({ rh: '30', wk: '5' }),
      'rh=30',
      q({ rh: '18', ly: '2k.2dk.2ldk', wk: '20', bt: 'a.m', so: 'newer' }),
      q({ ly: '2k.2dk.2ldk', wk: '20', bt: 'a.m', so: 'newer' }),
    ]);
  });

  it(`新しい ${MAX_HISTORY} 件だけを残す`, async () => {
    const db = fakeDatabase();
    const me = await open(db);
    const rents = ['5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '22', '24', '26', '28', '30', '35', '40', '50'];
    for (let i = 0; i < MAX_HISTORY + 8; i++) {
      tick(BURST_MS + 1);
      await me.change({ rh: rents[i % rents.length], wk: i % 2 ? '10' : '5' });
    }
    const hist = await boardHist(db);
    expect(hist).toHaveLength(MAX_HISTORY);
    expect(hist[0]).toBe(await boardCond(db));
  });

  it('履歴を書き込めなくても（ルールが古いままなど）、条件の共有は続けられる', async () => {
    const db = fakeDatabase();
    db.deny = (_method, path) => path.includes('/hist/');
    const me = await open(db);
    await me.change({ rh: '18' });
    const partner = await open(db);
    await partner.change({ ly: '2ldk' });
    expect(await boardCond(db)).toBe(q({ rh: '18', ly: '2ldk' }));
    expect(await boardHist(db)).toEqual([]);

    // 書けるようになったら、次の保存から残る（その時点の条件も写される）
    db.deny = null;
    tick(1000);
    await me.sync.refresh();
    await me.change({ wk: '10' });
    expect(await boardHist(db)).toEqual([q({ rh: '18', ly: '2ldk', wk: '10' }), q({ rh: '18', ly: '2ldk' })]);
  });

  it('条件を書き込めなかったら保存は失敗になり、次に読めたときに保存し直す', async () => {
    const db = fakeDatabase();
    const me = await open(db);
    await me.change({ rh: '18' });

    db.deny = (_method, path) => path.endsWith('/cond');
    me.edit({ ly: '2ldk' });
    await expect(me.sync.save()).rejects.toThrow();
    expect(me.sync.dirty).toBe(true);
    expect(await boardCond(db)).toBe('rh=18');

    db.deny = null;
    await me.sync.refresh(); // 読み直しのついでに保存し直す
    await me.sync.save();
    expect(me.sync.dirty).toBe(false);
    expect(await boardCond(db)).toBe(q({ rh: '18', ly: '2ldk' }));
  });
});
