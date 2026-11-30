// お気に入りは端末の localStorage に保存する（アカウント不要）。
import { useCallback, useEffect, useState } from 'react';
import { PROPERTY_BY_ID } from '../data/properties';

const KEY = 'futaribeya:favs';

function load(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && PROPERTY_BY_ID.has(x)) : [];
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

  return { ids, toggle, addMany };
}
