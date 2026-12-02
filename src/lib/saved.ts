// 名前を付けて保存した検索条件。
// - 共有ボードが使えるとき: サーバー側に保存し、鍵を持つ端末のあいだで共有する
// - 使えないとき: この端末の localStorage だけに保存する
// 検索条件の履歴（新しい 30 件だけ残る）と違い、自分で消すまで残る。
import { useCallback, useRef, useState } from 'react';
import { board, histId, initialBoard, type SavedCond } from './board';

const KEY = 'futaribeya:saved';
/** 名前の長さの上限 */
export const SAVED_NAME_MAX = 40;

function loadLocal(): SavedCond[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(v)) return [];
    return v.filter(
      (e): e is SavedCond => typeof e?.id === 'string' && typeof e?.name === 'string' && typeof e?.q === 'string' && typeof e?.at === 'number',
    );
  } catch {
    return [];
  }
}

function saveLocal(list: SavedCond[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // プライベートブラウズなどで保存できなくても、画面上では使えるようにする
  }
}

export function useSavedConds(onError?: (message: string) => void) {
  const client = board();
  const [list, setList] = useState<SavedCond[]>(() => (client ? initialBoard()?.saved ?? [] : loadLocal()));
  /** 保存中の変更の数。保存が終わるまでは、サーバーから読んだ内容で上書きしない */
  const pending = useRef(0);

  /** 最新を読み直す（一覧を開いたとき）。読めなければ例外 */
  const reload = useCallback(async () => {
    if (!client) {
      setList(loadLocal());
      return;
    }
    const state = await client.load();
    if (pending.current === 0) setList(state.saved);
  }, [client]);

  const update = useCallback(
    (change: (cur: SavedCond[]) => SavedCond[], write: (() => Promise<void>) | null, undo: (cur: SavedCond[]) => SavedCond[], failure: string) => {
      setList((cur) => {
        const next = change(cur);
        if (!client) saveLocal(next);
        return next;
      });
      if (!write) return;
      pending.current++;
      write()
        .catch(() => {
          setList(undo);
          onError?.(failure);
        })
        .finally(() => {
          pending.current--;
        });
    },
    [client, onError],
  );

  /** いまの条件を、名前を付けて保存する */
  const add = useCallback(
    (name: string, q: string) => {
      const at = Date.now();
      const entry: SavedCond = { id: histId(at), name: name.trim().slice(0, SAVED_NAME_MAX) || '名前なし', q, at };
      update(
        (cur) => [entry, ...cur],
        client ? () => client.putSaved(entry) : null,
        (cur) => cur.filter((e) => e.id !== entry.id),
        '条件を保存できませんでした。通信状況を確認してください',
      );
      return entry;
    },
    [client, update],
  );

  const remove = useCallback(
    (entry: SavedCond) => {
      update(
        (cur) => cur.filter((e) => e.id !== entry.id),
        client ? () => client.removeSaved(entry.id) : null,
        (cur) => (cur.some((e) => e.id === entry.id) ? cur : [...cur, entry].sort((a, b) => b.at - a.at)),
        '保存した条件を削除できませんでした。通信状況を確認してください',
      );
    },
    [client, update],
  );

  return { list, shared: client !== null, reload, add, remove };
}
