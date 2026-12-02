// 物件を開いたときに、その 1 件だけ掲載元の詳細（二人入居の可否・設備など）を取りに行く。
// ローカルで動かしているとき（npm start）だけ使える。公開サイトには API が無いので何も返らない。
import { useEffect, useState } from 'react';
import type { Property } from '../data/properties';

export interface Detail {
  twoOk: boolean | null;
  conditions: string | null;
  features: string[];
  structure: string | null;
  direction: string | null;
  moveIn: string | null;
  layoutDetail: string | null;
  contract: string | null;
  guarantee: string | null;
  otherInitial: string | null;
  otherCosts: string | null;
  insurance: string | null;
  parking: string | null;
  notes: string | null;
  updated: string | null;
  equipment: string | null;
}

export type DetailState = { status: 'none' | 'loading' | 'error' } | { status: 'ready'; detail: Detail };

const cache = new Map<string, Detail>();

/** 掲載元の詳細を取りに行く（取得済みなら覚えている結果）。取れなければ失敗する。SUUMO 以外の物件は null。 */
export async function loadDetail(p: Property): Promise<Detail | null> {
  if (p.source !== 'suumo') return null;
  const hit = cache.get(p.id);
  if (hit) return hit;
  const res = await fetch(`${import.meta.env.BASE_URL}api/detail?id=${encodeURIComponent(p.id)}`, { signal: AbortSignal.timeout(15000) });
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) throw new Error('unavailable');
  const detail = (await res.json()) as Detail;
  cache.set(p.id, detail);
  // 一覧にも反映されるよう、読み込み済みの物件にも書き戻す
  p.twoOk = detail.twoOk ?? p.twoOk;
  p.structure = detail.structure ?? p.structure;
  p.direction = detail.direction ?? p.direction;
  p.features = [...new Set([...p.features, ...detail.features])];
  return detail;
}

export function useDetail(p: Property): DetailState {
  const [state, setState] = useState<DetailState>(() => {
    const hit = cache.get(p.id);
    return hit ? { status: 'ready', detail: hit } : { status: p.source === 'suumo' ? 'loading' : 'none' };
  });

  useEffect(() => {
    if (p.source !== 'suumo' || cache.has(p.id)) return;
    let cancelled = false;
    loadDetail(p)
      .then((detail) => {
        if (!cancelled && detail) setState({ status: 'ready', detail });
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [p]);

  return state;
}
