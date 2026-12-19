// お気に入りと内見予定（どちらも物件 ID のリスト）。
// - 共有ボードが使えるとき: サーバー側に保存し、鍵を持つ端末のあいだで共有する（端末にも控えを残す）
// - 使えないとき: これまで通り、この端末の localStorage だけに保存する
// 内見予定は、お気に入りとは別の印。お気に入りに入れていない部屋にも付けられる。
import { useCallback, useEffect, useRef, useState } from 'react';
import { board, initialBoard, type BoardClient, type BoardState } from './board';

const REFRESH_MS = 30000;

interface ListSpec {
  /** この端末の控えを置く localStorage のキー */
  key: string;
  /** この端末のリストを共有ボードへ移し終えた印 */
  merged: string;
  pick: (state: BoardState) => string[];
  write: (client: BoardClient, id: string, on: boolean) => Promise<void>;
  /** 保存できなかったときの知らせ */
  failed: string;
}

const FAVS: ListSpec = {
  key: 'futaribeya:favs',
  merged: 'futaribeya:favs-merged',
  pick: (s) => s.favs,
  write: (c, id, on) => c.setFav(id, on),
  failed: 'お気に入りを保存できませんでした。通信状況を確認してください',
};

const VISITS: ListSpec = {
  key: 'futaribeya:visits',
  merged: 'futaribeya:visits-merged',
  pick: (s) => s.visits,
  write: (c, id, on) => c.setVisit(id, on),
  failed: '内見予定を保存できませんでした。通信状況を確認してください',
};

function load(key: string): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    // 募集が終わって一覧から消えた物件の ID も、本人が外すまでは残しておく
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function flag(name: string, set = false): boolean {
  try {
    if (set) localStorage.setItem(name, '1');
    return localStorage.getItem(name) === '1';
  } catch {
    return false;
  }
}

// お気に入り・内見予定・内見チェック（lib/checks.ts）は同じ時刻に読み直すので、ほぼ同時の読み込みは 1 回にまとめる
const SHARE_MS = 2000;
let lastLoad: { at: number; load: () => Promise<BoardState>; result: Promise<BoardState> } | null = null;
export function loadShared(loadState: () => Promise<BoardState>): Promise<BoardState> {
  if (lastLoad && lastLoad.load === loadState && Date.now() - lastLoad.at < SHARE_MS) return lastLoad.result;
  const result = loadState();
  lastLoad = { at: Date.now(), load: loadState, result };
  return result;
}

/**
 * @param loadState ボードを読み直す関数。検索条件の同期と読み込みを共用するために渡す（省略時はボードを直接読む）
 */
function useBoardList(spec: ListSpec, onError?: (message: string) => void, loadState?: () => Promise<BoardState>) {
  const client = board();
  // この端末に元からあったリスト。下の「控えを残す」処理で上書きされる前に読んでおく
  const localAtStart = useRef(load(spec.key));
  const merging = useRef(false);
  const [ids, setIds] = useState<string[]>(() => {
    const start = initialBoard();
    return start ? spec.pick(start) : localAtStart.current;
  });
  /** 保存中の変更の数。保存が終わるまでは、サーバーから読んだ内容で上書きしない */
  const pending = useRef(0);

  // 端末にも控えを残す（共有ボードにつながらないときの表示用）
  useEffect(() => {
    try {
      localStorage.setItem(spec.key, JSON.stringify(ids));
    } catch {
      // プライベートブラウズなどで保存できなくても、画面上では使えるようにする
    }
  }, [spec, ids]);

  const save = useCallback(
    (id: string, on: boolean) => {
      if (!client) return;
      pending.current++;
      spec
        .write(client, id, on)
        .catch(() => {
          // 保存できなかったら、画面上の変更を元に戻す
          setIds((cur) => (on ? cur.filter((x) => x !== id) : cur.includes(id) ? cur : [id, ...cur]));
          onError?.(spec.failed);
        })
        .finally(() => {
          pending.current--;
        });
    },
    [client, spec, onError],
  );

  // はじめて共有ボードにつながったとき、この端末だけにあったリストを移す。
  // すべて保存できてから「移し終えた」印を付ける（途中で失敗したら、次に開いたときにやり直す）。
  useEffect(() => {
    const start = initialBoard();
    if (!client || !start || merging.current || flag(spec.merged)) return;
    const remote = spec.pick(start);
    const onlyHere = localAtStart.current.filter((id) => !remote.includes(id));
    if (!onlyHere.length) {
      flag(spec.merged, true);
      return;
    }
    merging.current = true;
    pending.current++;
    setIds([...onlyHere, ...remote]);
    Promise.all(onlyHere.map((id) => spec.write(client, id, true)))
      .then(() => flag(spec.merged, true))
      .catch(() => {
        // 端末の控えには残っているので、次に開いたときにもう一度試す
      })
      .finally(() => {
        pending.current--;
      });
  }, [client, spec]);

  // ほかの端末での変更を取り込む（30 秒ごと、および画面に戻ってきたとき）
  useEffect(() => {
    if (!client) {
      const onStorage = (e: StorageEvent) => {
        if (e.key === spec.key) setIds(load(spec.key));
      };
      window.addEventListener('storage', onStorage);
      return () => window.removeEventListener('storage', onStorage);
    }
    let stopped = false;
    const read = loadState ?? client.load.bind(client);
    const refresh = async () => {
      if (document.hidden || pending.current > 0) return;
      try {
        const next = spec.pick(await loadShared(read));
        if (!stopped && pending.current === 0) setIds((cur) => (cur.join() === next.join() ? cur : next));
      } catch {
        // つながらないときは、いまの表示のままにする
      }
    };
    const timer = window.setInterval(refresh, REFRESH_MS);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [client, spec, loadState]);

  const toggle = useCallback(
    (id: string) => {
      const on = !ids.includes(id);
      setIds((cur) => (on ? (cur.includes(id) ? cur : [id, ...cur]) : cur.filter((x) => x !== id)));
      save(id, on);
    },
    [ids, save],
  );

  const addMany = useCallback(
    (list: string[]) => {
      const added = list.filter((id) => !ids.includes(id));
      setIds((cur) => [...added.filter((id) => !cur.includes(id)), ...cur]);
      for (const id of added) save(id, true);
    },
    [ids, save],
  );

  const removeMany = useCallback(
    (list: string[]) => {
      setIds((cur) => cur.filter((id) => !list.includes(id)));
      for (const id of list) save(id, false);
    },
    [save],
  );

  return { ids, toggle, addMany, removeMany, shared: client !== null };
}

/** お気に入り */
export const useFavorites = (onError?: (message: string) => void, loadState?: () => Promise<BoardState>) =>
  useBoardList(FAVS, onError, loadState);

/** 内見予定（お気に入りとは別の印） */
export const useVisits = (onError?: (message: string) => void, loadState?: () => Promise<BoardState>) =>
  useBoardList(VISITS, onError, loadState);
