// お気に入りの部屋の詳細に出す、周辺施設の一覧（スーパー・コンビニ・ドラッグストア・病院・ジム）。
// 調べ方は AI評価と同じ scripts/nearby.mjs（国土地理院の住所検索＋OpenStreetMap）。
// お気に入りに入れた時点で lib/nearby-collect.ts が調べてクラウドに残すので、ふつうは保存済みの結果を出す。
import { useEffect, useState } from 'react';
import { nearbyFor } from '../lib/nearby-collect';
import type { NearbyGroup, NearbyPlace as Place } from '../../scripts/nearby.mjs';
import { Icon } from './Icon';

interface Around {
  place: string;
  radius: number;
  concerns?: string;
  groups: NearbyGroup[];
}

type State = { status: 'loading' } | { status: 'ready'; around: Around } | { status: 'error' };

const SHOWN = 3;
const NEAR = 500;

/** 施設の地点を Googleマップで開く URL。 */
export function placeUrl(place: Place): string {
  const q = new URLSearchParams({ api: '1', query: `${place.lat},${place.lng}` });
  return `https://www.google.com/maps/search/?${q}`;
}

export function NearbyPlaces({ roomId, address }: { roomId: string; address: string }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setState({ status: 'loading' });
    nearbyFor(roomId, address).then((found) => {
      if (alive) setState(found ? { status: 'ready', around: found } : { status: 'error' });
    });
    return () => {
      alive = false;
    };
  }, [roomId, address, attempt]);

  return (
    <section className="box nearby">
      <h4>周辺の施設</h4>
      {state.status === 'loading' && <p className="hint">調べています…</p>}
      {state.status === 'error' && (
        <p className="hint">
          調べられませんでした。
          <button type="button" className="link-btn" onClick={() => setAttempt((n) => n + 1)}>
            もう一度調べる
          </button>
        </p>
      )}
      {state.status === 'ready' && (
        <>
          {/* 種類ごとに、いちばん近い1件と件数だけを見せる。押すと近い順の一覧が開く。 */}
          {state.around.groups.map((group) => {
            const nearest = group.places[0];
            if (!nearest) {
              return (
                <div className="nearby-group none" key={group.label}>
                  <b>{group.label}</b>
                  <span>{state.around.radius}m以内に無し</span>
                </div>
              );
            }
            const near = group.places.filter((place) => place.meters <= NEAR).length;
            const rest = group.places.length - SHOWN;
            return (
              <details className="nearby-group" key={group.label}>
                <summary>
                  <b>{group.label}</b>
                  <span className="nearby-nearest">
                    {nearest.name} 約{nearest.meters}m
                  </span>
                  <span className="nearby-count">
                    {NEAR}m内 {near}件
                  </span>
                  <Icon name="down" size={14} />
                </summary>
                <ul className="nearby-list">
                  {group.places.slice(0, SHOWN).map((place, i) => (
                    <li key={`${place.name}-${i}`}>
                      <a href={placeUrl(place)} target="_blank" rel="noopener noreferrer">
                        {place.name}
                      </a>
                      <span className="nearby-meters">約{place.meters}m</span>
                      {place.hours && <small>{place.hours}</small>}
                    </li>
                  ))}
                  {rest > 0 && (
                    <li className="nearby-rest">
                      ほか{rest}件（{state.around.radius}m以内）
                    </li>
                  )}
                </ul>
              </details>
            );
          })}
          {state.around.concerns && <p className="hint">{state.around.concerns}</p>}
          <p className="hint">
            「{state.around.place}」の中心からの直線距離（建物からは数百mずれることがあります）。© OpenStreetMap contributors
          </p>
        </>
      )}
    </section>
  );
}
