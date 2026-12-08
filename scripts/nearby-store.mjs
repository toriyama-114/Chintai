// 部屋ごとの周辺施設を、共有ボードと同じ鍵で暗号化してクラウド（Firebase）に置く。鍵付きリンクを開いた端末から読める。
// PC（npm run nearby）とブラウザ（src/lib/nearby-collect.ts）の両方から使う。暗号の形は src/lib/board.ts の boardVault と同じ。
//
// データベース上の形（AI評価と同じ場所に、ハッシュの材料を変えて置く。ルールを公開し直さなくて済むように）:
//   /reviews/<ボードID>/saved/<「nearby:物件ID:」を鍵と混ぜたハッシュ> = 暗号化した { kind: 'nearby', roomId, address, savedAt, place, radius, concerns, groups }
//
// 地図データ（OpenStreetMap）は ODbL なので、出典を示せば保存して使い回してよい。
const ROOM_ID = /^(?:[sdheb]\d{1,24}|[pr][0-9A-Za-z_]{1,32})$/;
/** これより古い結果は調べ直す（店の開店・閉店に追いつくため） */
export const STALE_MS = 30 * 24 * 60 * 60 * 1000;

const text = new TextEncoder();
const fromB64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0));
const toB64 = (bytes) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
const concat = (a, b) => {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
};

/** 鍵から、ボードID・ハッシュ・暗号化・復号を作る（src/lib/board.ts の boardVault と同じ形）。 */
export async function vault(keyB64) {
  const raw = fromB64(keyB64);
  const aes = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const digest = async (label) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', concat(text.encode(label), raw))),
    (b) => b.toString(16).padStart(2, '0')).join('');
  return {
    boardId: (await digest('board:')).slice(0, 32),
    digest,
    async seal(value) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      return toB64(concat(iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, text.encode(JSON.stringify(value))))));
    },
    async open(sealed) {
      if (typeof sealed !== 'string') return null;
      try {
        const bytes = fromB64(sealed);
        return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, aes, bytes.slice(12))));
      } catch {
        return null;
      }
    },
  };
}

/** 保存した周辺施設として正しい形か（別の部屋の値や、AI評価を取り違えないように）。 */
export const isSavedNearby = (value, roomId) => value?.kind === 'nearby' && value.roomId === roomId
  && typeof value.savedAt === 'string' && typeof value.place === 'string' && Array.isArray(value.groups);

export async function nearbyStore({ dbUrl, keyB64, fetchFn = fetch }) {
  const v = await vault(keyB64);
  const base = `${dbUrl.replace(/\/+$/, '')}/reviews/${v.boardId}/saved`;
  const path = async (roomId) => {
    if (!ROOM_ID.test(roomId)) throw new Error('bad room id');
    return `${base}/${(await v.digest(`nearby:${roomId}:`)).slice(0, 24)}.json`;
  };
  return {
    vault: v,
    /** 保存されている周辺施設。無ければ null。 */
    async load(roomId) {
      const res = await fetchFn(await path(roomId));
      if (!res.ok) throw new Error(`nearby read failed: ${res.status}`);
      const saved = await v.open(await res.json());
      return isSavedNearby(saved, roomId) ? saved : null;
    },
    async put(saved) {
      const res = await fetchFn(await path(saved.roomId), { method: 'PUT', body: JSON.stringify(await v.seal(saved)) });
      if (!res.ok) throw new Error(`nearby write failed: ${res.status}`);
    },
  };
}

/** nearbyLookup() の結果を、保存する形にする。 */
export const toSaved = (roomId, address, found, now = new Date()) => ({
  kind: 'nearby', roomId, address, savedAt: now.toISOString(),
  place: found.place, radius: found.radius, concerns: found.concerns ?? '', groups: found.groups,
});

/** 保存済みの結果が使えるか（住所が同じで、古すぎない）。 */
export const isFresh = (saved, address, now = Date.now()) =>
  !!saved && saved.address === address && now - Date.parse(saved.savedAt) < STALE_MS;
