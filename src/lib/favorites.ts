// お気に入り。
// - 共有ボードが使えるとき: サーバー側に保存し、鍵を持つ端末のあいだで共有する（端末にも控えを残す）
// - 使えないとき: これまで通り、この端末の localStorage だけに保存する
import { useCallback, useEffect, useRef, useState } from 'react';
import { board, initialBoard, type BoardState } from './board';

const KEY = 'futaribeya:favs';
/** この端末のお気に入りを共有ボードへ移し終えた印 */
const MERGED = 'futaribeya:favs-merged';
const REFRESH_MS = 30000;

function load(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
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

/**
 * @param loadState ボードを読み直す関数。検索条件の同期と読み込みを共用するために渡す（省略時はボードを直接読む）
 */
export function useFavorites(onError?: (message: string) => void, loadState?: () => Promise<BoardState>) {
  const client = board();
  // この端末に元からあったお気に入り。下の「控えを残す」処理で上書きされる前に読んでおく
  const localAtStart = useRef(load());
  const merging = useRef(false);
  const [ids, setIds] = useState<string[]>(() => initialBoard()?.favs ?? localAtStart.current);
  /** 保存中の変更の数。保存が終わるまでは、サーバーから読んだ内容で上書きしない */
  const pending = useRef(0);

  // 端末にも控えを残す（共有ボードにつながらないときの表示用）
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(ids));
    } catch {
      // プライベートブラウズなどで保存できなくても、画面上では使えるようにする
    }
  }, [ids]);

  const save = useCallback(
    (id: string, on: boolean) => {
      if (!client) return;
      pending.current++;
      client
        .setFav(id, on)
        .catch(() => {
          // 保存できなかったら、画面上の変更を元に戻す
          setIds((cur) => (on ? cur.filter((x) => x !== id) : cur.includes(id) ? cur : [id, ...cur]));
          onError?.('お気に入りを保存できませんでした。通信状況を確認してください');
        })
        .finally(() => {
          pending.current--;
        });
    },
    [client, onError],
  );

  // はじめて共有ボードにつながったとき、この端末だけにあったお気に入りを移す。
  // すべて保存できてから「移し終えた」印を付ける（途中で失敗したら、次に開いたときにやり直す）。
  useEffect(() => {
    const remote = initialBoard()?.favs;
    if (!client || !remote || merging.current || flag(MERGED)) return;
    const onlyHere = localAtStart.current.filter((id) => !remote.includes(id));
    if (!onlyHere.length) {
      flag(MERGED, true);
      return;
    }
    merging.current = true;
    pending.current++;
    setIds([...onlyHere, ...remote]);
    Promise.all(onlyHere.map((id) => client.setFav(id, true)))
      .then(() => flag(MERGED, true))
      .catch(() => {
        // 端末の控えには残っているので、次に開いたときにもう一度試す
      })
      .finally(() => {
        pending.current--;
      });
  }, [client]);

  // ほかの端末での変更を取り込む（30 秒ごと、および画面に戻ってきたとき）
  useEffect(() => {
    if (!client) {
      const onStorage = (e: StorageEvent) => {
        if (e.key === KEY) setIds(load());
      };
      window.addEventListener('storage', onStorage);
      return () => window.removeEventListener('storage', onStorage);
    }
    let stopped = false;
    const refresh = async () => {
      if (document.hidden || pending.current > 0) return;
      try {
        const state = await (loadState ? loadState() : client.load());
        if (!stopped && pending.current === 0) setIds((cur) => (cur.join() === state.favs.join() ? cur : state.favs));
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
  }, [client, loadState]);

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
