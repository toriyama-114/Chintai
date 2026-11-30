// 駅間の所要時間（概算）を求める。
// ノード =（路線, 駅）。同じ駅の別路線へは乗り換えコストをかけて移動する。
import { LINES, THROUGH, WALK_LINKS } from './stations';

const TRANSFER_MIN = 5;
const THROUGH_MIN = 1;

interface Edge {
  to: number;
  cost: number;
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

function link(a: number, b: number, cost: number) {
  adj[a].push({ to: b, cost });
  adj[b].push({ to: a, cost });
}

for (const l of LINES) {
  for (let i = 0; i < l.stations.length - 1; i++) {
    link(node(l.id, l.stations[i]), node(l.id, l.stations[i + 1]), l.hop);
  }
  if (l.loop) link(node(l.id, l.stations[l.stations.length - 1]), node(l.id, l.stations[0]), l.hop);
}

const through = new Set(THROUGH.flatMap(([a, b, s]) => [`${a}|${b}|${s}`, `${b}|${a}|${s}`]));
for (const [station, ids] of byStation) {
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const direct = through.has(`${nodeLine[ids[i]]}|${nodeLine[ids[j]]}|${station}`);
      link(ids[i], ids[j], direct ? THROUGH_MIN : TRANSFER_MIN);
    }
  }
}

for (const [a, b, min] of WALK_LINKS) {
  for (const na of byStation.get(a) ?? []) {
    for (const nb of byStation.get(b) ?? []) link(na, nb, min);
  }
}

const cache = new Map<string, Map<string, number>>();

/** 指定した駅から全駅への所要時間（分・概算）。未知の駅なら空の Map。 */
export function travelTimesFrom(station: string): Map<string, number> {
  const hit = cache.get(station);
  if (hit) return hit;

  const n = nodeStation.length;
  const dist = new Array<number>(n).fill(Infinity);
  const done = new Array<boolean>(n).fill(false);
  for (const s of byStation.get(station) ?? []) dist[s] = 0;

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
      if (d < dist[e.to]) dist[e.to] = d;
    }
  }

  const result = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    if (dist[i] === Infinity) continue;
    const cur = result.get(nodeStation[i]);
    if (cur === undefined || dist[i] < cur) result.set(nodeStation[i], dist[i]);
  }
  for (const [k, v] of result) result.set(k, Math.round(v));
  cache.set(station, result);
  return result;
}
