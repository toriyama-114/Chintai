// 間取りと面積から描く、間取り図のイメージ（実際の図面ではない）。
import type { Property } from '../data/properties';

interface Room {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  sub?: string;
  fill: string;
  small?: boolean;
}

const C = { ldk: '#fff1d1', bed: '#e1f0e8', wet: '#e1ebf7', hall: '#eee8df', kitchen: '#fde3cb', wall: '#4b463f' };
const X0 = 12;
const X1 = 228;
const Y0 = 22;
const Y1 = 170;
const WET_W = 58;

const jo = (n: number) => `${Math.max(3, Math.round(n * 2) / 2)}帖`;

function planRooms(p: Property): Room[] {
  const kind = p.layout.replace(/^\d/, ''); // R / K / DK / LDK
  const beds = kind === 'R' ? 0 : Number(p.layout[0]);
  const h = Y1 - Y0;
  const rx = X0 + WET_W;
  const rw = X1 - rx;
  const rooms: Room[] = [];

  // 水回り（左の列）
  const wet: [string, number, string][] = [
    ['玄関', 0.22, C.hall],
    ['トイレ', 0.2, C.wet],
    ['洗面', 0.22, C.wet],
    ['浴室', 0.36, C.wet],
  ];
  let y = Y0;
  for (const [label, ratio, fill] of wet) {
    rooms.push({ x: X0, y, w: WET_W, h: h * ratio, label, fill, small: true });
    y += h * ratio;
  }

  // 居室に使える広さ（帖）
  const total = (p.area / 1.62) * 0.7;

  if (kind === 'R') {
    rooms.push({ x: rx, y: Y0, w: rw, h, label: '洋室', sub: jo(total), fill: C.bed });
  } else if (kind === 'K') {
    const kw = 34;
    rooms.push({ x: rx, y: Y0, w: kw, h, label: 'K', fill: C.kitchen, small: true });
    const each = (total - 2.5) / beds;
    for (let i = 0; i < beds; i++) {
      rooms.push({ x: rx + kw, y: Y0 + (h / beds) * i, w: rw - kw, h: h / beds, label: '洋室', sub: jo(each), fill: C.bed });
    }
  } else {
    const living = Math.min(24, Math.max(kind === 'LDK' ? 8 : 4.5, total * (kind === 'LDK' ? 0.5 : 0.36)));
    const each = Math.max(4.5, (total - living) / beds);
    const lh = h * (beds >= 3 ? 0.5 : 0.56);
    rooms.push({ x: rx, y: Y0, w: rw, h: lh, label: kind, sub: jo(living), fill: C.ldk });
    for (let i = 0; i < beds; i++) {
      rooms.push({ x: rx + (rw / beds) * i, y: Y0 + lh, w: rw / beds, h: h - lh, label: '洋室', sub: jo(each), fill: C.bed, small: beds >= 3 });
    }
  }
  return rooms;
}

export function FloorPlan({ p, compact = false }: { p: Property; compact?: boolean }) {
  const rooms = planRooms(p);
  const balcony = p.features.includes('balcony');
  return (
    <svg className="plan" viewBox="0 0 240 180" role="img" aria-label={`${p.layout}の間取りイメージ`}>
      {balcony && (
        <>
          <rect x={X0 + WET_W} y={7} width={X1 - X0 - WET_W} height={15} fill="#f6f2ea" stroke={C.wall} strokeWidth="1.2" strokeDasharray="4 3" />
          {!compact && (
            <text x={(X0 + WET_W + X1) / 2} y={17.5} fontSize="7.5" textAnchor="middle" fill="#7a746b">
              バルコニー
            </text>
          )}
        </>
      )}
      {rooms.map((r, i) => (
        <g key={i}>
          <rect x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} stroke={C.wall} strokeWidth="1.4" />
          {!compact && (
            <text
              x={r.x + r.w / 2}
              y={r.y + r.h / 2 + (r.sub ? -2 : 3.5)}
              fontSize={r.small ? 8.5 : 11.5}
              fontWeight="700"
              textAnchor="middle"
              fill="#3a362f"
            >
              {r.label}
              {r.sub && (
                <tspan x={r.x + r.w / 2} dy="12" fontSize="8.5" fontWeight="400" fill="#6f6a63">
                  {r.sub}
                </tspan>
              )}
            </text>
          )}
        </g>
      ))}
      <rect x={X0} y={Y0} width={X1 - X0} height={Y1 - Y0} fill="none" stroke={C.wall} strokeWidth="3.2" />
    </svg>
  );
}
