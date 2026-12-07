// 駅間の所要時間（概算）と、そのときに通る経路を求める。
// ノード =（路線, 駅）。同じ駅の別路線へは乗り換えコストをかけて移動する。待ち時間は含めない。
import { LINES, SLOW_TRANSFERS, THROUGH, WALK_LINKS } from './stations';

export const TRANSFER_MIN = 5;
const THROUGH_MIN = 1;

/**
 * 時間（小数）を分に丸める（0.5 は切り上げ）。
 * 駅間の時間は 2.1 分などの小数を足していくので、足す順番（行きと帰り）によって 10.5 が 10.4999… になり、
 * そのまま丸めると行きと帰りで 1 分ずれる。わずかに足してから丸めて、どちら向きでも同じ分にする。
 */
const minutes = (v: number) => Math.round(v + 1e-6);

/** 辺の種類: 同じ路線の隣の駅へ／同じ駅での乗り換え／直通運転／駅名の違う駅への徒歩連絡 */
type EdgeKind = 'hop' | 'transfer' | 'through' | 'walk';

interface Edge {
  to: number;
  cost: number;
  kind: EdgeKind;
}

const nodeStation: string[] = [];
const nodeLine: string[] = [];
const index = new Map<string, number>();
const byStation = new Map<string, number[]>();
const adj: Edge[][] = [];

function node(lineId: string, station: string): number {
  const key = `${lineId}|${station}`;
  let i = index.get(key);
  if (i === undefined) {
    i = nodeStation.length;
    nodeStation.push(station);
    nodeLine.push(lineId);
    index.set(key, i);
    adj.push([]);
    const list = byStation.get(station);
    if (list) list.push(i);
    else byStation.set(station, [i]);
  }
  return i;
}

function link(a: number, b: number, cost: number, kind: EdgeKind) {
  adj[a].push({ to: b, cost, kind });
  adj[b].push({ to: a, cost, kind });
}

for (const l of LINES) {
  for (let i = 0; i < l.stations.length - 1; i++) {
    link(node(l.id, l.stations[i]), node(l.id, l.stations[i + 1]), l.hop, 'hop');
  }
  if (l.loop) link(node(l.id, l.stations[l.stations.length - 1]), node(l.id, l.stations[0]), l.hop, 'hop');
}

const slow = new Map(SLOW_TRANSFERS.map(([line, station, min]) => [`${line}|${station}`, min]));
const transferMin = (station: string, a: string, b: string) =>
  Math.max(slow.get(`${a}|${station}`) ?? TRANSFER_MIN, slow.get(`${b}|${station}`) ?? TRANSFER_MIN);

const through = new Set(THROUGH.flatMap(([a, b, s]) => [`${a}|${b}|${s}`, `${b}|${a}|${s}`]));
for (const [station, ids] of byStation) {
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const direct = through.has(`${nodeLine[ids[i]]}|${nodeLine[ids[j]]}|${station}`);
      link(ids[i], ids[j], direct ? THROUGH_MIN : transferMin(station, nodeLine[ids[i]], nodeLine[ids[j]]), direct ? 'through' : 'transfer');
    }
  }
}

// 離れたホーム（SLOW_TRANSFERS）へは、ふつうの乗り換えより余分にかかる分を徒歩連絡にも足す
const farther = (node: number) => (slow.get(`${nodeLine[node]}|${nodeStation[node]}`) ?? TRANSFER_MIN) - TRANSFER_MIN;
for (const [a, b, min] of WALK_LINKS) {
  for (const na of byStation.get(a) ?? []) {
    for (const nb of byStation.get(b) ?? []) link(na, nb, min + farther(na) + farther(nb), 'walk');
  }
}

interface Search {
  dist: number[];
  /** 最短経路で 1 つ前のノード（出発駅のノードは -1） */
  prev: number[];
  prevKind: (EdgeKind | null)[];
}

const searches = new Map<string, Search>();

/** 指定した駅（の全路線のノード。lines を渡すとその路線のノードだけ）から、全ノードへの最短時間と、どこから来たか。 */
function search(station: string, lines?: string[]): Search {
  const key = lines ? `${station}|${lines.join(',')}` : station;
  const hit = searches.get(key);
  if (hit) return hit;

  const n = nodeStation.length;
  const dist = new Array<number>(n).fill(Infinity);
  const prev = new Array<number>(n).fill(-1);
  const prevKind = new Array<EdgeKind | null>(n).fill(null);
  const done = new Array<boolean>(n).fill(false);
  for (const s of byStation.get(station) ?? []) if (!lines || lines.includes(nodeLine[s])) dist[s] = 0;

  for (;;) {
    let u = -1;
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      if (!done[i] && dist[i] < best) {
        best = dist[i];
        u = i;
      }
    }
    if (u < 0) break;
    done[u] = true;
    for (const e of adj[u]) {
      const d = best + e.cost;
      if (d < dist[e.to]) {
        dist[e.to] = d;
        prev[e.to] = u;
        prevKind[e.to] = e.kind;
      }
    }
  }

  const result = { dist, prev, prevKind };
  searches.set(key, result);
  return result;
}

const cache = new Map<string, Map<string, number>>();

/**
 * 指定した駅から全駅への所要時間（分・概算）。未知の駅なら空の Map。
 * 路線網は行きと帰りで同じ時間なので、全駅からこの駅までの時間としても使える。
 * lines を渡すと、その路線のホームから出る（その路線で着く）経路に限る。
 */
export function travelTimesFrom(station: string, lines?: string[]): Map<string, number> {
  const key = lines ? `${station}|${lines.join(',')}` : station;
  const hit = cache.get(key);
  if (hit) return hit;

  const { dist } = search(station, lines);
  const result = new Map<string, number>();
  for (let i = 0; i < dist.length; i++) {
    if (dist[i] === Infinity) continue;
    const cur = result.get(nodeStation[i]);
    if (cur === undefined || dist[i] < cur) result.set(nodeStation[i], dist[i]);
  }
  for (const [k, v] of result) result.set(k, minutes(v));
  cache.set(key, result);
  return result;
}

/** 経路の 1 区間 */
export type RouteLeg =
  /** 1 つの路線に乗る。stations は乗る駅から降りる駅まで（途中の駅を含む） */
  | { kind: 'ride'; line: string; stations: string[]; minutes: number }
  /** 同じ駅で別の路線に乗り換える（through は直通運転で、ほぼそのまま乗っていける） */
  | { kind: 'transfer'; at: string; from: string; to: string; through: boolean; minutes: number }
  /** 名前の違う駅まで歩いて乗り換える */
  | { kind: 'walk'; from: string; to: string; minutes: number };

export interface Route {
  from: string;
  to: string;
  /** 合計（分）。travelTimesFrom(from).get(to) と同じ値 */
  minutes: number;
  legs: RouteLeg[];
}

/**
 * from 駅から to 駅までの最短経路（乗車・乗り換え・駅間の徒歩の区間に分けたもの）。どちらかが未知の駅・つながらないときは null。
 * 区間の分数は、合計と食い違わないよう、通過した時刻を丸めた差にしている。
 * toLines を渡すと、そのいずれかの路線で to 駅に着く経路に限る（駅の出口が路線ごとに違うときのため）。
 */
export function routeBetween(from: string, to: string, toLines?: string[]): Route | null {
  const goals = byStation.get(to)?.filter((i) => !toLines || toLines.includes(nodeLine[i]));
  if (!byStation.has(from) || !goals?.length) return null;
  if (from === to) return { from, to, minutes: 0, legs: [] };

  const { dist, prev, prevKind } = search(from);
  let goal = -1;
  for (const g of goals) if (goal < 0 || dist[g] < dist[goal]) goal = g;
  if (goal < 0 || dist[goal] === Infinity) return null;

  const path: number[] = [];
  for (let u = goal; u >= 0; u = prev[u]) path.unshift(u);

  const legs: RouteLeg[] = [];
  const minutesBetween = (a: number, b: number) => minutes(dist[b]) - minutes(dist[a]);
  let rideStart = -1;
  const closeRide = (end: number) => {
    if (rideStart < 0) return;
    const stations = path.slice(path.indexOf(rideStart), path.indexOf(end) + 1).map((i) => nodeStation[i]);
    legs.push({ kind: 'ride', line: nodeLine[end], stations, minutes: minutesBetween(rideStart, end) });
    rideStart = -1;
  };
  for (let k = 1; k < path.length; k++) {
    const a = path[k - 1];
    const b = path[k];
    const kind = prevKind[b];
    if (kind === 'hop') {
      if (rideStart < 0) rideStart = a;
      continue;
    }
    closeRide(a);
    if (kind === 'walk') legs.push({ kind: 'walk', from: nodeStation[a], to: nodeStation[b], minutes: minutesBetween(a, b) });
    else legs.push({ kind: 'transfer', at: nodeStation[b], from: nodeLine[a], to: nodeLine[b], through: kind === 'through', minutes: minutesBetween(a, b) });
  }
  closeRide(path[path.length - 1]);

  return { from, to, minutes: minutes(dist[goal]), legs };
}
