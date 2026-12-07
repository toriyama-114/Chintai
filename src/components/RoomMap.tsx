// 部屋の詳細に出す地図（Leaflet＋地理院タイル）。詳細を開いたときだけ読み込む（React.lazy）。
// - 会社までの経路: 家 →（徒歩）→ 乗る駅 →（路線ごとの色の線。乗り換え駅に印）→ 降りる駅 →（徒歩）→ 会社
//   駅と駅のあいだは直線で結ぶ（線路の形はたどらない）。駅の位置は src/data/station-coords.ts。
// - 周辺の施設: 周辺施設の一覧（NearbyPlaces）と同じ結果を、種類ごとのアイコンで置く。凡例で種類ごとに出し入れできる。
// 家の位置は国土地理院の住所検索で求めた町丁目の中心（建物とは数百mずれることがある）。
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { useEffect, useRef, useState } from 'react';
import type { SavedNearby } from '../../scripts/nearby-store.mjs';
import type { NearbyPlace } from '../../scripts/nearby.mjs';
import type { Property } from '../data/properties';
import { STATION_COORDS } from '../data/station-coords';
import { LINE_BY_ID, SLOW_TRANSFERS } from '../data/stations';
import { TRANSFER_MIN } from '../data/transit';
import { homePoint, type Point } from '../lib/geo';
import { nearbyFor } from '../lib/nearby-collect';
import { OFFICE as OFFICE_POINT, type OfficeCommute } from '../lib/office';
import { HOME, OFFICE, categoryGlyph, glyphHtml, type Glyph } from './map-icons';
import { placeUrl } from './NearbyPlaces';

type Tab = 'route' | 'nearby';
type Loaded<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'error' };

const TILES = 'https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png';
const TILE_CREDIT = '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener noreferrer">地理院タイル</a>';
const DATA_CREDIT = '駅・施設 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';
const WALK_COLOR = '#6b665f';
/** 周辺施設を数える目安の半径（NearbyPlaces の「500m内」と同じ） */
const NEAR = 500;

const lineName = (id: string) => LINE_BY_ID.get(id)?.short ?? id;
const lineColor = (id: string) => LINE_BY_ID.get(id)?.color ?? '#555';
const stationAt = (station: string) => {
  const c = STATION_COORDS[station];
  return c ? L.latLng(c[0], c[1]) : null;
};

function icon(glyph: Glyph, size: number) {
  return L.divIcon({ html: glyphHtml(glyph, size), className: 'map-icon', iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
}

/** 地図に出す文字は、外から来た名前（施設名）もあるので、HTML ではなく textContent で入れる */
function textEl(className: string, ...lines: (string | [string, string])[]): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  for (const line of lines) {
    if (typeof line === 'string') {
      const span = document.createElement('span');
      span.textContent = line;
      el.append(span);
    } else {
      const a = document.createElement('a');
      a.textContent = line[0];
      a.href = line[1];
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      el.append(a);
    }
  }
  return el;
}

/** 経路の 1 行（区間の分数の表と、帯グラフの両方に使う） */
interface Row {
  kind: 'walk' | 'ride' | 'transfer' | 'through';
  title: string;
  detail: string;
  minutes: number;
  color: string;
}

export function routeRows(c: OfficeCommute): Row[] {
  const rows: Row[] = [
    {
      kind: 'walk',
      title: c.access.bus ? 'バス・徒歩' : '徒歩',
      detail: `家 → ${c.home}駅`,
      minutes: c.access.walk,
      color: WALK_COLOR,
    },
  ];
  for (const leg of c.route.legs) {
    if (leg.kind === 'ride') {
      rows.push({
        kind: 'ride',
        title: lineName(leg.line),
        detail: `${leg.stations[0]} → ${leg.stations.at(-1)}（${leg.stations.length - 1}駅）`,
        minutes: leg.minutes,
        color: lineColor(leg.line),
      });
    } else if (leg.kind === 'transfer') {
      rows.push({
        kind: leg.through ? 'through' : 'transfer',
        title: leg.through ? '直通' : '乗り換え',
        detail: `${leg.at}駅（${lineName(leg.from)} → ${lineName(leg.to)}）`,
        minutes: leg.minutes,
        color: '#c9c1b5',
      });
    } else {
      rows.push({ kind: 'transfer', title: '歩いて乗り換え', detail: `${leg.from}駅 → ${leg.to}駅`, minutes: leg.minutes, color: '#c9c1b5' });
    }
  }
  rows.push({
    kind: 'walk',
    title: '徒歩',
    detail: `${c.office.station}駅${c.office.exit ? `（${c.office.exit}）` : ''} → 会社`,
    minutes: c.office.walk,
    color: WALK_COLOR,
  });
  return rows;
}

function drawRoute(layer: L.LayerGroup, c: OfficeCommute | null, home: L.LatLng | null): L.LatLng[] {
  const office = L.latLng(OFFICE_POINT.lat, OFFICE_POINT.lng);
  const points: L.LatLng[] = [office];
  const walk = (a: L.LatLng | null, b: L.LatLng | null) => {
    if (a && b) L.polyline([a, b], { color: WALK_COLOR, weight: 3, dashArray: '1 7', lineCap: 'round' }).addTo(layer);
  };
  if (c) {
    const start = stationAt(c.home);
    walk(home, start);
    if (start) points.push(start);
    const stops = new Map<string, string>([[c.home, '乗る']]);
    for (const leg of c.route.legs) {
      if (leg.kind === 'ride') {
        const line = leg.stations.map(stationAt).filter((p): p is L.LatLng => !!p);
        const color = lineColor(leg.line);
        // 日比谷線の銀色のような淡い色も淡色地図の上で見えるよう、濃い縁取りをつける
        L.polyline(line, { color: '#26231f', weight: 9, opacity: 0.55 }).addTo(layer);
        L.polyline(line, { color, weight: 6 }).addTo(layer);
        for (const p of line.slice(1, -1)) L.circleMarker(p, { radius: 2.5, color, weight: 1.5, fillColor: '#fff', fillOpacity: 1 }).addTo(layer);
        points.push(...line);
      } else if (leg.kind === 'walk') {
        walk(stationAt(leg.from), stationAt(leg.to));
        stops.set(leg.from, '乗り換え');
        stops.set(leg.to, '乗り換え');
      } else {
        stops.set(leg.at, leg.through ? '直通' : '乗り換え');
      }
    }
    const end = stationAt(c.office.station);
    walk(end, office);
    stops.set(c.office.station, c.home === c.office.station ? '最寄り' : '降りる');
    for (const [station, role] of stops) {
      const at = stationAt(station);
      if (!at) continue;
      // 駅名の札は、家や会社の印にかぶらない側に出す
      const beside = station === c.home ? home : station === c.office.station ? office : null;
      const left = !!beside && beside.lng > at.lng;
      L.circleMarker(at, { radius: 6, color: '#26231f', weight: 2.5, fillColor: '#fff', fillOpacity: 1 })
        .bindTooltip(textEl('map-label-text', `${station}`, role), {
          permanent: true,
          direction: left ? 'left' : 'right',
          offset: [left ? -8 : 8, 0],
          className: 'map-label',
        })
        .addTo(layer);
    }
  }
  if (home) {
    points.push(home);
    L.marker(home, { icon: icon(HOME, 34), zIndexOffset: 1000, title: '家' }).addTo(layer);
  }
  L.marker(office, { icon: icon(OFFICE, 34), zIndexOffset: 1000, title: '会社' }).addTo(layer);
  return points;
}

function drawNearby(layer: L.LayerGroup, home: L.LatLng, around: SavedNearby | null, hidden: Set<string>) {
  L.circle(home, { radius: NEAR, color: '#1e7b6c', weight: 2.5, opacity: 0.9, dashArray: '6 6', fillOpacity: 0.06 }).addTo(layer);
  for (const group of around?.groups ?? []) {
    if (hidden.has(group.label)) continue;
    const glyph = categoryGlyph(group.label);
    group.places.forEach((place: NearbyPlace, i) => {
      L.marker([place.lat, place.lng], { icon: icon(glyph, 26), zIndexOffset: -i, title: place.name, alt: group.label })
        .bindPopup(textEl('map-popup', place.name, `${group.label}・約${place.meters}m`, ...(place.hours ? [place.hours] : []), ['Googleマップで開く', placeUrl(place)]))
        .addTo(layer);
    });
  }
  L.marker(home, { icon: icon(HOME, 34), zIndexOffset: 1000, title: '家' }).addTo(layer);
}

export default function RoomMap({ p, commute, nearby }: { p: Property; commute: OfficeCommute | null; nearby: boolean }) {
  const [tab, setTab] = useState<Tab>('route');
  const [home, setHome] = useState<Loaded<Point>>({ status: 'loading' });
  const [around, setAround] = useState<Loaded<SavedNearby>>({ status: 'loading' });
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<{ map: L.Map; layer: L.LayerGroup } | null>(null);
  const fitted = useRef('');
  /** 合わせた表示範囲。地図に触れるまでは、大きさが変わるたびにこの範囲に合わせ直す */
  const view = useRef<{ bounds: L.LatLngBounds; options: L.FitBoundsOptions } | null>(null);
  const touched = useRef(false);
  const showing: Tab = nearby ? tab : 'route';

  useEffect(() => {
    let alive = true;
    setHome({ status: 'loading' });
    homePoint(p.address).then((point) => {
      if (alive) setHome(point ? { status: 'ready', value: point } : { status: 'error' });
    });
    return () => {
      alive = false;
    };
  }, [p.address]);

  useEffect(() => {
    if (!nearby) return;
    let alive = true;
    setAround({ status: 'loading' });
    nearbyFor(p.id, p.address).then((found) => {
      if (alive) setAround(found ? { status: 'ready', value: found } : { status: 'error' });
    });
    return () => {
      alive = false;
    };
  }, [nearby, p.id, p.address]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // ホイールはシートのスクロールに使う（地図の拡大縮小はボタンかピンチで）
    const map = L.map(el, { scrollWheelZoom: false, zoomSnap: 0.5 }).setView([OFFICE_POINT.lat, OFFICE_POINT.lng], 13);
    map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener noreferrer">Leaflet</a>');
    L.tileLayer(TILES, { maxZoom: 18, attribution: `${TILE_CREDIT} | ${DATA_CREDIT}` }).addTo(map);
    mapRef.current = { map, layer: L.layerGroup().addTo(map) };
    fitted.current = '';
    // シートが開くアニメーションなどで大きさが変わったら、地図を描き直す（まだ触れていなければ範囲も合わせ直す）
    const resize = new ResizeObserver(() => {
      map.invalidateSize();
      if (view.current && !touched.current) map.fitBounds(view.current.bounds, view.current.options);
    });
    resize.observe(el);
    const touch = () => {
      touched.current = true;
    };
    el.addEventListener('pointerdown', touch);
    return () => {
      resize.disconnect();
      el.removeEventListener('pointerdown', touch);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const current = mapRef.current;
    if (!current) return;
    const { map, layer } = current;
    layer.clearLayers();
    const homeAt = home.status === 'ready' ? L.latLng(home.value.lat, home.value.lng) : null;
    // 表示範囲を合わせ直すのは、タブや家の位置が変わったときだけ（凡例で種類を出し入れしたときは動かさない）
    const key = `${showing}|${home.status}`;
    const refit = fitted.current !== key;
    fitted.current = key;
    const fit = (bounds: L.LatLngBounds, options: L.FitBoundsOptions) => {
      view.current = { bounds, options };
      touched.current = false;
      map.invalidateSize();
      map.fitBounds(bounds, options);
    };
    if (showing === 'route') {
      const points = drawRoute(layer, commute, homeAt);
      if (refit) fit(L.latLngBounds(points), { padding: [40, 40], maxZoom: 16 });
    } else if (homeAt) {
      drawNearby(layer, homeAt, around.status === 'ready' ? around.value : null, hidden);
      if (refit) fit(homeAt.toBounds(1700), {});
    }
  }, [showing, home, around, hidden, commute]);

  const toggle = (label: string) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });

  const rows = commute ? routeRows(commute) : [];

  return (
    <div className="room-map-body">
      {nearby && (
        <div className="seg" role="tablist" aria-label="地図に出す内容">
          <button type="button" role="tab" aria-selected={showing === 'route'} className={showing === 'route' ? 'on' : ''} onClick={() => setTab('route')}>
            会社までの経路
          </button>
          <button type="button" role="tab" aria-selected={showing === 'nearby'} className={showing === 'nearby' ? 'on' : ''} onClick={() => setTab('nearby')}>
            周辺の施設
          </button>
        </div>
      )}

      <div className="map-canvas" ref={box} role="region" aria-label={showing === 'route' ? '会社までの経路の地図' : '周辺の施設の地図'} />

      {showing === 'route' && (
        <div className="route">
          {commute ? (
            <>
              <p className="route-total">
                会社まで <b>約{commute.minutes}分</b>
                <small>ドアツードア</small>
              </p>
              <div className="route-bar" aria-hidden="true">
                {rows.map((row, i) => (
                  <i key={i} className={row.kind} style={{ flexGrow: Math.max(row.minutes, 0.6), background: row.color }} />
                ))}
              </div>
              <ol className="route-legs">
                {rows.map((row, i) => (
                  <li key={i} className={row.kind}>
                    <span className="route-dot" style={{ background: row.color }} />
                    <b>{row.title}</b>
                    <span className="route-detail">{row.detail}</span>
                    <span className="route-min">{row.minutes}分</span>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <p className="hint">最寄り駅がこのアプリの路線データに無いため、会社までの経路を出せません。</p>
          )}
          <p className="hint">
            {home.status === 'error' ? '家の位置を地図に置けませんでした。' : '家の位置は町丁目の中心です（建物とは数百mずれることがあります）。'}
            乗車・乗り換えは概算で、待ち時間を含みません（乗り換えは{TRANSFER_MIN}分{SLOW_TRANSFERS.map(([line, station, min]) => `、${station}駅の${lineName(line)}との乗り換えは${min}分`).join('')}で数えます）。線は駅と駅を直線で結んでいます。
          </p>
        </div>
      )}

      {showing === 'nearby' && (
        <div className="map-legend-box">
          {around.status === 'ready' ? (
            <>
              <ul className="map-legend">
                {around.value.groups.map((group) => {
                  const off = hidden.has(group.label);
                  return (
                    <li key={group.label}>
                      <button type="button" aria-pressed={!off} className={off ? 'off' : ''} onClick={() => toggle(group.label)}>
                        <span dangerouslySetInnerHTML={{ __html: glyphHtml(categoryGlyph(group.label), 22) }} />
                        {group.label}
                        <small>{group.places.length}件</small>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="hint">
                家から{around.value.radius}m以内（点線の円は{NEAR}m）。印を押すと名前と距離が出ます。凡例を押すと、その種類を隠せます。
              </p>
            </>
          ) : (
            <p className="hint">{around.status === 'loading' ? '周辺の施設を調べています…' : '周辺の施設を調べられませんでした。'}</p>
          )}
          {home.status === 'error' && <p className="hint">家の位置を地図に置けませんでした。</p>}
        </div>
      )}
    </div>
  );
}
