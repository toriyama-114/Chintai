// nearby.mjs を、ブラウザ側（TypeScript）から使うための型。
export function nearbyLookup(fetcher?: typeof fetch): (address: string) => Promise<{ place: string; lines: string[] } | null>;
