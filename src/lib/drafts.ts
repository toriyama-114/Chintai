// ドラフト: お気に入りに似た条件の新着物件。
//
// - 毎日の取得で初めて見つけた物件（daysAgo が DRAFT_DAYS 日以内）のうち、どれかのお気に入りに似ているものを出す。
//   取得のたびにアプリを開けば、その日の新着がドラフトに入る。DRAFT_DAYS 日を過ぎた物件は、ドラフトから外れる。
// - ♡ でお気に入りに入れると、ドラフトからは外れる（お気に入りの画面に移る）。
// - 「見送る」を押した物件は、この端末に覚えておき、二度と出さない（もとに戻すこともできる）。
import { useCallback, useEffect, useState } from 'react';
import type { Property } from '../data/properties';
import { canonicalStation } from '../data/stations';

/** 初めて見つけてから何日までの物件を新着として扱うか */
export const DRAFT_DAYS = 14;

/** 似ていると見なす幅 */
const MONTHLY_RATE = 0.1;
const AREA_RATE = 0.15;
const AGE_YEARS = 10;
const WALK_MORE = 5;

export interface DraftMatch {
  p: Property;
  /** いちばん似ているお気に入り */
  like: Property;
  /** 似ている点（画面に出す短い言葉） */
  reasons: string[];
  /** 同じ建物・同じ間取りで、ほかに新着の部屋（階や面積の違う部屋や、同じ部屋の別の掲載）。p と同じ並び順 */
  others: Property[];
}

/**
 * 同じ建物の同じ間取り（2LDK など）か。新築の建物は同じ間取りの部屋が階違い・面積違いで何件も載り、
 * 同じ部屋が建物名を伏せた掲載（「〇〇線 〇〇駅 13階建 新築」など）でも載るので、名前と面積は比べない。
 */
const buildingKey = (p: Property) => [p.type, p.address, p.floors, p.age, p.layoutLabel].join('|');

const monthly = (p: Property) => p.rent + p.fee;
const station = (name: string) => canonicalStation(name) ?? name;

function yenDiff(diff: number): string {
  if (diff === 0) return '月額が同じ';
  return `月額${diff > 0 ? '+' : '−'}${Math.abs(diff).toLocaleString('ja-JP')}円`;
}

/**
 * p がお気に入り f に似ているか。似ていれば似ている点の一覧、似ていなければ null。
 * 建物の種類と間取りが同じで、同じ駅を使え（徒歩はお気に入りより5分長いまで）、
 * 管理費込みの月額が±10%、面積が±15%、築年数が±10年に入るものを「似ている」とする。
 */
export function similarTo(p: Property, f: Property): string[] | null {
  if (p.id === f.id || p.type !== f.type || p.layoutLabel !== f.layoutLabel) return null;
  if (Math.abs(monthly(p) - monthly(f)) > monthly(f) * MONTHLY_RATE) return null;
  if (Math.abs(p.area - f.area) > f.area * AREA_RATE) return null;
  if (Math.abs(p.age - f.age) > AGE_YEARS) return null;
  const shared = p.access.find((a) => !a.bus && f.access.some((b) => !b.bus && station(b.station) === station(a.station) && a.walk <= b.walk + WALK_MORE));
  if (!shared) return null;
  return [`${station(shared.station)}駅 徒歩${shared.walk}分`, p.layoutLabel, yenDiff(monthly(p) - monthly(f))];
}

/**
 * ドラフトに出す物件。新着順（同じ日なら月額の差が小さい順）。
 * 同じ建物・同じ間取りの部屋は 1 件にまとめ、いちばん上に来る部屋を代表にして、残りを others に入れる。
 * @param favorites お気に入りの物件（いまのデータにあるもの）
 * @param skip 「見送る」を押した物件の ID
 */
export function findDrafts(properties: Property[], favorites: Property[], skip: ReadonlySet<string>): DraftMatch[] {
  if (!favorites.length) return [];
  const favIds = new Set(favorites.flatMap((f) => [f.id, ...(f.aliases ?? [])]));
  const out: (DraftMatch & { gap: number })[] = [];
  for (const p of properties) {
    // 別のサイトの同じ部屋とまとめて ID が変わった部屋は、前の ID（aliases）で見送ってあれば出さない
    if (p.daysAgo === null || p.daysAgo > DRAFT_DAYS || favIds.has(p.id) || skip.has(p.id) || p.aliases?.some((id) => skip.has(id))) continue;
    let best: (DraftMatch & { gap: number }) | null = null;
    for (const f of favorites) {
      const reasons = similarTo(p, f);
      const gap = Math.abs(monthly(p) - monthly(f));
      if (reasons && (!best || gap < best.gap)) best = { p, like: f, reasons, gap, others: [] };
    }
    if (best) out.push(best);
  }
  out.sort((a, b) => (a.p.daysAgo ?? 0) - (b.p.daysAgo ?? 0) || a.gap - b.gap || a.p.id.localeCompare(b.p.id));
  const groups = new Map<string, DraftMatch & { gap: number }>();
  for (const m of out) {
    const head = groups.get(buildingKey(m.p));
    if (head) head.others.push(m.p);
    else groups.set(buildingKey(m.p), m);
  }
  return [...groups.values()].map(({ gap: _gap, ...m }) => m);
}

/** ドラフトの 1 件にまとめた部屋の ID（代表と、同じ建物・同じ間取りのほかの部屋）。「見送る」はまとめて外す。 */
export const draftRoomIds = (m: DraftMatch) => [m.p.id, ...m.others.map((p) => p.id)];

// ---- 「見送る」を押した物件（この端末に保存） ----

const SKIP_KEY = 'futaribeya:draft-skip';

function loadSkips(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(SKIP_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function useDraftSkips() {
  const [ids, setIds] = useState<string[]>(loadSkips);

  useEffect(() => {
    try {
      localStorage.setItem(SKIP_KEY, JSON.stringify(ids));
    } catch {
      // 保存できなくても、画面を開いているあいだは使えるようにする
    }
  }, [ids]);

  // ほかのタブで見送った分も反映する
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === SKIP_KEY) setIds(loadSkips());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const skip = useCallback((list: string[]) => setIds((cur) => [...list.filter((id) => !cur.includes(id)), ...cur]), []);
  /** 見送った物件を、すべてドラフトに戻す */
  const restoreAll = useCallback((list: string[]) => setIds((cur) => cur.filter((id) => !list.includes(id))), []);

  return { ids, skip, restoreAll };
}
