// お気に入りは端末の localStorage に保存する（アカウント不要）。
import { useCallback, useEffect, useState } from 'react';

const KEY = 'futaribeya:favs';

function load(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    // 募集が終わって一覧から消えた物件の ID も、本人が外すまでは残しておく
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function useFavorites() {
  const [ids, setIds] = useState<string[]>(load);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(ids));
    } catch {
      // プライベートブラウズなどで保存できなくても、画面上では使えるようにする
    }
  }, [ids]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY) setIds(load());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const toggle = useCallback((id: string) => {
    setIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [id, ...cur]));
  }, []);

  const addMany = useCallback((list: string[]) => {
    setIds((cur) => [...list.filter((id) => !cur.includes(id)), ...cur]);
  }, []);

  const removeMany = useCallback((list: string[]) => {
    setIds((cur) => cur.filter((id) => !list.includes(id)));
  }, []);

  return { ids, toggle, addMany, removeMany };
}
