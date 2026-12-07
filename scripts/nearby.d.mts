// nearby.mjs を、ブラウザ側（TypeScript）から使うための型。
// lines は、買い物・通院の施設（周辺施設の採点に使う）。concerns は、線路・幹線道路・歓楽街の店など、掲載文がふつう触れないもの。
// groups は、部屋の詳細に一覧で出すための、種類ごとの施設（近い順。meters は 50m 単位に丸めた直線距離）。
export interface NearbyPlace { name: string; meters: number; hours: string; lat: number; lng: number }
export interface NearbyGroup { label: string; places: NearbyPlace[] }
export interface Nearby { place: string; lines: string[]; concerns?: string; groups?: NearbyGroup[]; radius?: number }
export function nearbyLookup(fetcher?: typeof fetch): (address: string) => Promise<Nearby | null>;
/** 住所 → 座標（国土地理院の住所検索。町丁目までの住所なので、返るのは町丁目の中心）。見つからなければ null。 */
export function geocode(address: string, fetcher?: typeof fetch): Promise<{ lat: number; lng: number; title: string } | null>;
