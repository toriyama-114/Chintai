import type { Property } from '../data/properties';
import { canonicalStation } from '../data/stations';
import { floorLabel } from './conditions';

const MIN_PEERS = 5;
const monthly = (p: Property) => p.rent + p.fee;
export const money = (amount: number) => `${Math.round(amount).toLocaleString('ja-JP')}円`;

function median(rooms: Property[], value: (p: Property) => number) {
  const sorted = rooms.map(value).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[middle]) / 2;
}

function similarRooms(p: Property, listings: Property[]) {
  const from = p.access[0];
  if (!from) return [];
  const station = canonicalStation(from.station) ?? from.station;
  return listings.filter((other) => {
    const access = other.access[0];
    return other.id !== p.id && other.ward === p.ward && other.layoutLabel === p.layoutLabel
      && other.type === p.type && Math.abs(other.area - p.area) <= p.area * 0.1
      && Math.abs(other.age - p.age) <= 10 && access && Boolean(access.bus) === Boolean(from.bus)
      && Math.abs(access.walk - from.walk) <= 5 && (canonicalStation(access.station) ?? access.station) === station;
  });
}

function priceClues(p: Property, peers: Property[]): string[] {
  const clues: string[] = [];
  // 両群とも3件以上あり、実際に同条件側の募集額が低かったときだけ候補にする。
  function compare(a: Property[], b: Property[], aLabel: string, bLabel: string, subject: string) {
    if (a.length < 3 || b.length < 3) return;
    const first = median(a, monthly);
    const second = median(b, monthly);
    if (first >= second) return;
    clues.push(`${subject} 類似募集の管理費込み中央値は、${aLabel}（${a.length}件）が${money(first)}、${bLabel}（${b.length}件）が${money(second)}です。`);
  }

  if (p.type !== 'house' && p.floor !== null && p.floor <= 1) {
    compare(peers.filter((q) => q.floor !== null && q.floor <= 1), peers.filter((q) => q.floor !== null && q.floor >= 2),
      '1階以下', '2階以上', `この部屋は${floorLabel(p)}です。`);
  }
  if (p.age >= 6) {
    const near = peers.filter((q) => q.age > 0 && Math.abs(q.age - p.age) <= 2);
    const newer = peers.filter((q) => q.age > 0 && q.age <= p.age - 5);
    compare(near, newer, '築年数がこの部屋の前後2年', 'この部屋より5年以上新しい募集', `この建物は築${p.age}年です。`);
  }
  if (p.direction?.includes('北')) {
    compare(peers.filter((q) => q.direction?.includes('北')), peers.filter((q) => q.direction?.includes('南')),
      '北寄り', '南寄り', `掲載上の向きは${p.direction}です。`);
  }
  return clues;
}

export function reviewFavorite(p: Property, listings: Property[]) {
  const peers = similarRooms(p, listings);
  if (peers.length < MIN_PEERS) return { kind: 'insufficient' as const, count: peers.length };
  const monthlyMedian = median(peers, monthly);
  const delta = monthly(p) - monthlyMedian;
  const rentMedian = median(peers, (q) => q.rent);
  const amounts = peers.map(monthly).sort((a, b) => a - b);
  return {
    kind: 'compared' as const, count: peers.length, monthlyMedian, delta, rentMedian,
    min: amounts[0], max: amounts[amounts.length - 1],
    buildingGroups: new Set(peers.map((q) => JSON.stringify([q.address, q.name]))).size,
    clues: delta < 0 ? priceClues(p, peers) : [],
    examples: peers.sort((a, b) => Math.abs(monthly(a) - monthlyMedian) - Math.abs(monthly(b) - monthlyMedian) || a.id.localeCompare(b.id)).slice(0, 3),
  };
}
