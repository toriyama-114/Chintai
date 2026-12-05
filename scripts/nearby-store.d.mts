// nearby-store.mjs を、ブラウザ側（TypeScript）から使うための型。
import type { Nearby, NearbyGroup } from './nearby.mjs';

export interface SavedNearby {
  kind: 'nearby';
  roomId: string;
  /** 調べたときの住所（変わっていたら調べ直す） */
  address: string;
  savedAt: string;
  /** 検索の中心にした町丁目 */
  place: string;
  radius: number;
  concerns: string;
  groups: NearbyGroup[];
}

export interface NearbyStore {
  load(roomId: string): Promise<SavedNearby | null>;
  put(saved: SavedNearby): Promise<void>;
}

export const STALE_MS: number;
export function nearbyStore(options: { dbUrl: string; keyB64: string; fetchFn?: typeof fetch }): Promise<NearbyStore>;
export function isSavedNearby(value: unknown, roomId: string): value is SavedNearby;
export function toSaved(roomId: string, address: string, found: Nearby & { groups: NearbyGroup[]; radius: number }, now?: Date): SavedNearby;
export function isFresh(saved: SavedNearby | null, address: string, now?: number): saved is SavedNearby;
