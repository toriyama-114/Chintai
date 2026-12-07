// 地図のマーカーと凡例で使う、丸い地にアイコンを白で描いた印。Leaflet の divIcon と、React の凡例の両方で同じ見た目にする。
// 中身はこのファイルに書いた定数だけ（外から来た文字は入れない）。

export interface Glyph {
  color: string;
  /** 24×24 の SVG の中身 */
  body: string;
}

export const HOME: Glyph = { color: '#1e7b6c', body: '<path d="M4 11.5 12 5l8 6.5M6.5 10v9h11v-9M10.5 19v-4.5h3V19"/>' };
export const OFFICE: Glyph = {
  color: '#26231f',
  body: '<rect x="6" y="4" width="12" height="16" rx="1"/><path d="M9.5 8h1m3 0h1m-5 3.5h1m3 0h1M10.5 20v-3.5h3V20"/>',
};

/** 周辺施設の種類（scripts/nearby.mjs の CATEGORIES の label）ごとの印 */
export const CATEGORY_GLYPHS: Record<string, Glyph> = {
  スーパー: { color: '#2e8b57', body: '<path d="M3 4.5h2.5l2.2 10h10.1L20 7.5H6.4"/><circle cx="9.5" cy="18.8" r="1.4"/><circle cx="16.3" cy="18.8" r="1.4"/>' },
  コンビニ: { color: '#3b6fd9', body: '<path d="M4 9.5 5.5 4.5h13L20 9.5M5.5 9.5V20h13V9.5M4 9.5h16M10 20v-5h4v5"/>' },
  'ドラッグストア・薬局': {
    color: '#8e44ad',
    body: '<path d="M10.2 4.8a4.2 4.2 0 0 1 6 6l-5.4 5.4a4.2 4.2 0 0 1-6-6z"/><path d="m7.5 7.5 6 6"/>',
  },
  '病院・診療所': { color: '#d4452e', body: '<path d="M12 5.5v13M5.5 12h13" stroke-width="3"/>' },
  ジム: { color: '#c9740f', body: '<path d="M7 7.5v9M17 7.5v9M4 10v4M20 10v4M7 12h10"/>' },
};

const FALLBACK: Glyph = { color: '#6b665f', body: '<circle cx="12" cy="12" r="3.5"/>' };
export const categoryGlyph = (label: string): Glyph => CATEGORY_GLYPHS[label] ?? FALLBACK;

/** 印の HTML（丸い地＋白い線のアイコン） */
export function glyphHtml(glyph: Glyph, size: number): string {
  const icon = size * 0.62;
  return (
    `<span class="map-pin" style="width:${size}px;height:${size}px;background:${glyph.color}">` +
    `<svg width="${icon}" height="${icon}" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${glyph.body}</svg>` +
    '</span>'
  );
}
