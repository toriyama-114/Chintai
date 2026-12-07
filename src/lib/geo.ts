// 物件の住所 → 地図に置く位置。周辺施設と同じ国土地理院の住所検索なので、位置は町丁目の中心になる。
// 同じ住所を何度も問い合わせないよう、このページを開いているあいだは結果を覚えておく（失敗したものは次に開いたとき調べ直す）。
import { geocode } from '../../scripts/nearby.mjs';

export interface Point {
  lat: number;
  lng: number;
  title: string;
}

const cache = new Map<string, Promise<Point | null>>();

export function homePoint(address: string): Promise<Point | null> {
  let hit = cache.get(address);
  if (!hit) {
    hit = geocode(address).catch(() => null);
    cache.set(address, hit);
    hit.then((point) => {
      if (!point) cache.delete(address);
    });
  }
  return hit;
}
