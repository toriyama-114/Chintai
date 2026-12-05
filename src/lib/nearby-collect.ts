// お気に入りとドラフトの部屋の周辺施設を集めて、クラウドに残す。
// - お気に入りとドラフトに入っている部屋のうち、まだ調べていない（または 30 日より古い・住所が変わった）ものを 1 件ずつ調べる。
//   アプリを開いたとき、お気に入りに足したとき、ドラフトに新着が入ったときに動く。ほかの端末で足したお気に入りも、取り込んだ時点で調べる。
// - 同じ住所の部屋（同じ建物のほかの部屋など）は、地図データを調べ直さずに同じ結果を使う。
// - 結果は scripts/nearby-store.mjs の形でクラウドに暗号化して保存するので、2 台目の端末や次に開いたときは調べ直さない。
// - 鍵が無い・保存先が未設定の環境では、このページを開いているあいだだけ覚えておく。
import { useEffect } from 'react';
import { BOARD_DB_URL } from '../board-config';
import { storedKey } from '../data/remote';
import { isFresh, nearbyStore, toSaved, type NearbyStore, type SavedNearby } from '../../scripts/nearby-store.mjs';
import { lookupNearby } from './review-client';

/** 調べられなかった部屋を、次に試すまでの間（公開の地図サーバーが混んでいることがあるため） */
const RETRY_MS = 10 * 60 * 1000;

let pendingStore: Promise<NearbyStore | null> | undefined;
function store(): Promise<NearbyStore | null> {
  pendingStore ??= (async () => {
    const key = storedKey();
    // 暗号化の機能は https か localhost でしか使えない
    if (!BOARD_DB_URL || !key || typeof crypto === 'undefined' || !crypto.subtle) return null;
    try {
      return await nearbyStore({ dbUrl: BOARD_DB_URL, keyB64: key });
    } catch {
      return null;
    }
  })();
  return pendingStore;
}

const memory = new Map<string, SavedNearby>();
/** 住所ごとの、いちばん新しい結果（同じ建物のほかの部屋は、地図データを調べ直さずにこれを使う） */
const byAddress = new Map<string, SavedNearby>();
const remember = (saved: SavedNearby) => {
  memory.set(saved.roomId, saved);
  byAddress.set(saved.address, saved);
};
const inflight = new Map<string, Promise<SavedNearby | null>>();
const failedAt = new Map<string, number>();

/**
 * 部屋の周辺施設。保存済みがあればそれを、無ければ地図データで調べて保存する。調べられなければ null。
 * 同じ部屋を同時に頼まれても（詳細画面と自動収集など）、調べるのは 1 回だけ。
 */
export function nearbyFor(roomId: string, address: string): Promise<SavedNearby | null> {
  const known = memory.get(roomId);
  if (isFresh(known ?? null, address)) return Promise.resolve(known!);
  const running = inflight.get(roomId);
  if (running) return running;
  const task = (async () => {
    const cloud = await store();
    if (cloud) {
      try {
        const saved = await cloud.load(roomId);
        if (isFresh(saved, address)) {
          remember(saved);
          return saved;
        }
      } catch {
        // 読めなくても、調べて表示はする
      }
    }
    const same = byAddress.get(address);
    let saved: SavedNearby;
    if (isFresh(same ?? null, address)) {
      saved = { ...same!, roomId };
    } else {
      const found = await lookupNearby(address);
      if (!found?.groups || !found.radius) {
        failedAt.set(roomId, Date.now());
        return null;
      }
      saved = toSaved(roomId, address, { ...found, groups: found.groups, radius: found.radius });
    }
    remember(saved);
    failedAt.delete(roomId);
    await cloud?.put(saved).catch(() => {
      // 保存できなくても、このページを開いているあいだは memory から使う
    });
    return saved;
  })().finally(() => inflight.delete(roomId));
  inflight.set(roomId, task);
  return task;
}

/** お気に入りの部屋の周辺施設を、まだ無いものから 1 件ずつ集める。 */
export function useNearbyCollector(rooms: { id: string; address: string }[]) {
  const key = rooms.map((r) => `${r.id}@${r.address}`).join('|');
  useEffect(() => {
    let stopped = false;
    (async () => {
      for (const room of rooms) {
        if (stopped) return;
        if (!room.address || Date.now() - (failedAt.get(room.id) ?? 0) < RETRY_MS) continue;
        await nearbyFor(room.id, room.address);
      }
    })();
    return () => {
      stopped = true;
    };
    // rooms の中身が変わったときだけ動かす（key に部屋と住所をまとめてある）
  }, [key]);
}
