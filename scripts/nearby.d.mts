// nearby.mjs を、ブラウザ側（TypeScript）から使うための型。
// lines は、買い物・通院の施設（周辺施設の採点に使う）。concerns は、線路・幹線道路・歓楽街の店など、掲載文がふつう触れないもの。
export function nearbyLookup(fetcher?: typeof fetch): (address: string) => Promise<{ place: string; lines: string[]; concerns?: string } | null>;
