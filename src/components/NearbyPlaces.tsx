// お気に入りの部屋の詳細に出す、周辺施設の一覧（スーパー・コンビニ・ドラッグストア・病院）。
// 調べ方は AI評価と同じ scripts/nearby.mjs（国土地理院の住所検索＋OpenStreetMap）で、同じ住所の結果は使い回す。
import { useEffect, useState } from 'react';
import { lookupNearby } from '../lib/review-client';
import type { NearbyGroup, NearbyPlace as Place } from '../../scripts/nearby.mjs';

interface Around {
  place: string;
  radius: number;
  concerns?: string;
  groups: NearbyGroup[];
}

type State = { status: 'loading' } | { status: 'ready'; around: Around } | { status: 'error' };

const SHOWN = 5;
const NEAR = 500;

/** 施設の地点を Googleマップで開く URL。 */
export function placeUrl(place: Place): string {
  const q = new URLSearchParams({ api: '1', query: `${place.lat},${place.lng}` });
  return `https://www.google.com/maps/search/?${q}`;
}

export function NearbyPlaces({ address }: { address: string }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setState({ status: 'loading' });
    lookupNearby(address).then((found) => {
      if (!alive) return;
      const { place, concerns, groups, radius = 800 } = found ?? {};
      setState(place && groups ? { status: 'ready', around: { place, concerns, groups, radius } } : { status: 'error' });
    });
    return () => {
      alive = false;
    };
  }, [address, attempt]);

  return (
    <section className="box nearby">
      <h4>周辺の施設</h4>
      {state.status === 'loading' && <p className="hint">地図データで周辺の施設を調べています…</p>}
      {state.status === 'error' && (
        <p className="hint">
          周辺の施設を調べられませんでした。
          <button type="button" className="link-btn" onClick={() => setAttempt((n) => n + 1)}>
            もう一度調べる
          </button>
        </p>
      )}
      {state.status === 'ready' && (
        <>
          {state.around.groups.map((group) => {
            const near = group.places.filter((place) => place.meters <= NEAR).length;
            const rest = group.places.length - SHOWN;
            return (
              <div className="nearby-group" key={group.label}>
                <div className="nearby-head">
                  <b>{group.label}</b>
                  <span>
                    {group.places.length
                      ? `${NEAR}m以内に${near}件・${state.around.radius}m以内に${group.places.length}件`
                      : `${state.around.radius}m以内に見つからない`}
                  </span>
                </div>
                {group.places.length > 0 && (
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
                    {rest > 0 && <li className="nearby-rest">ほか{rest}件</li>}
                  </ul>
                )}
              </div>
            );
          })}
          {state.around.concerns && <p className="hint">{state.around.concerns}</p>}
          <p className="hint">
            OpenStreetMapで「{state.around.place}」の中心から調べた結果です。距離は直線で、建物の実際の位置とは数百mずれることがあります。地図に登録されていない店は出ません。
          </p>
        </>
      )}
    </section>
  );
}
