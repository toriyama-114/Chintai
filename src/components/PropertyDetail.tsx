import { FEATURE_GROUPS, SOURCE_LABEL, TYPE_LABEL, type Property } from '../data/properties';
import {
  ageLabel,
  annotate,
  depositLabel,
  floorLabel,
  initialCost,
  man,
  yen,
  WHO_LABEL,
  type Conditions,
  type Who,
} from '../lib/conditions';
import { lazy, Suspense, useMemo } from 'react';
import { useDetail } from '../lib/detail';
import { OFFICE, officeCommute } from '../lib/office';
import { Icon } from './Icon';
import { NearbyPlaces } from './NearbyPlaces';
import { AccessLine, PlanImage } from './PropertyCard';
import { Sheet } from './Sheet';
import { RoomReview } from './RoomReview';

// 地図（Leaflet）は大きいので、詳細を開いたときに読み込む
const RoomMap = lazy(() => import('./RoomMap'));

interface Props {
  p: Property;
  listings: Property[];
  onOpenRoom: (id: string) => void;
  c: Conditions;
  fav: boolean;
  /** 内見予定の印が付いているか（お気に入りとは別の印） */
  visit: boolean;
  /** 周辺施設の一覧を出すか（お気に入りと、ドラフトに出ている部屋。どちらも自動で調べてある） */
  nearby?: boolean;
  onFav: () => void;
  onVisit: () => void;
  onShare: () => void;
  onPickCommute: (who: Who) => void;
  onClose: () => void;
}

/** 物件の所在地から通勤先の駅までの電車経路を、Googleマップで開く URL。 */
export function transitRouteUrl(address: string, station: string): string {
  const q = new URLSearchParams({ api: '1', origin: address, destination: `${station}駅`, travelmode: 'transit' });
  return `https://www.google.com/maps/dir/?${q}`;
}

/** 物件の所在地を、Googleマップで開く URL。 */
export function placeMapUrl(address: string): string {
  const q = new URLSearchParams({ api: '1', query: address });
  return `https://www.google.com/maps/search/?${q}`;
}

/** 物件の所在地から会社までの電車経路を、Googleマップで開く URL（会社は座標で渡す）。 */
export function officeRouteUrl(address: string, office: { lat: number; lng: number }): string {
  const q = new URLSearchParams({ api: '1', origin: address, destination: `${office.lat},${office.lng}`, travelmode: 'transit' });
  return `https://www.google.com/maps/dir/?${q}`;
}

function listedLabel(p: Property): string | null {
  if (p.daysAgo === null) return null;
  return p.daysAgo === 0 ? '本日見つけた物件' : `${p.daysAgo}日前に見つけた物件`;
}

export function PropertyDetail({ p, listings, onOpenRoom, c, fav, visit, nearby = fav, onFav, onVisit, onShare, onPickCommute, onClose }: Props) {
  const hit = annotate(p, c);
  const cost = initialCost(p);
  const state = useDetail(p);
  const detail = state.status === 'ready' ? state.detail : null;
  const site = SOURCE_LABEL[p.source];

  const twoOk = detail?.twoOk ?? p.twoOk;
  const features = new Set([...p.features, ...(detail?.features ?? [])]);
  const structure = detail?.structure ?? p.structure;
  const direction = detail?.direction ?? p.direction;
  const listed = listedLabel(p);
  const commute = useMemo(() => officeCommute(p), [p]);

  const commuteRow = (who: Who, station: string | undefined, minutes: number | null, max: number | null | undefined) => {
    const cls = who.toLowerCase();
    if (!station || minutes === null) {
      return (
        <button type="button" className="commute-set" onClick={() => onPickCommute(who)}>
          <span className={`who-badge ${cls}`}>{who}</span>
          {WHO_LABEL[who]}の通勤先を設定する
          <Icon name="right" size={16} />
        </button>
      );
    }
    const known = Number.isFinite(minutes);
    const over = known && max != null && minutes > max;
    return (
      <div className="commute-bar">
        <div className="commute-bar-head">
          <span className={`who-badge ${cls}`}>{who}</span>
          <span className="commute-dest">{station}駅まで</span>
          <b>{known ? `約${minutes}分` : '不明'}</b>
        </div>
        {known ? (
          <div className="bar">
            <i className={cls} style={{ width: `${Math.min(100, (minutes / 75) * 100)}%` }} />
          </div>
        ) : (
          <p className="hint">最寄り駅がこのアプリの路線データに無いため、計算できません。</p>
        )}
        {over && <p className="warn">設定した上限（{max}分）を超えています</p>}
        <a className="map-route" href={transitRouteUrl(p.address, station)} target="_blank" rel="noopener noreferrer">
          Googleマップで経路を見る
          <Icon name="right" size={14} />
        </a>
      </div>
    );
  };

  const extra: [string, string | null | undefined][] = [
    ['条件', detail?.conditions],
    ['間取り詳細', detail?.layoutDetail],
    ['契約期間', detail?.contract],
    ['保証会社', detail?.guarantee],
    ['ほか初期費用', detail?.otherInitial],
    ['ほか諸費用', detail?.otherCosts],
    ['駐車場', detail?.parking],
    ['備考', detail?.notes],
    ['情報更新日', detail?.updated],
  ];

  return (
    <Sheet
      title={p.name}
      onClose={onClose}
      footer={
        <div className="detail-actions">
          <button type="button" className={fav ? 'btn ghost fav-btn on' : 'btn ghost fav-btn'} aria-pressed={fav} onClick={onFav}>
            <Icon name="heart" filled={fav} />
            {fav ? '保存済み' : 'お気に入り'}
          </button>
          <button type="button" className={visit ? 'btn ghost visit-btn on' : 'btn ghost visit-btn'} aria-pressed={visit} onClick={onVisit}>
            <Icon name={visit ? 'calendar-check' : 'calendar'} />
            内見予定
          </button>
          <button type="button" className="btn primary" onClick={onShare}>
            <Icon name="share" />
            共有
          </button>
        </div>
      }
    >
      <div className="detail">
        <div className="detail-plan">
          <PlanImage p={p} />
          {!p.plan && !p.image && <span className="plan-note">間取りイメージ</span>}
        </div>

        <div className="detail-title">
          <div className="badges">
            {p.daysAgo !== null && p.daysAgo <= 3 && <span className="new-badge static">NEW</span>}
            {twoOk === true && <span className="tag-two">二人入居可</span>}
            {twoOk === false && <span className="tag-warn">二人入居不可</span>}
            {twoOk === null && (
              <span className="tag-plain">{state.status === 'loading' ? '二人入居：確認中…' : '二人入居：要確認'}</span>
            )}
            {p.source !== 'suumo' && <span className="tag-source">{site}</span>}
            <span className="tag-plain">{TYPE_LABEL[p.type]}</span>
          </div>
          <h3>
            {p.name}
            {p.room && <small> {p.room}号室</small>}
          </h3>
          <p className="rent big">
            <b>{man(p.rent)}</b>
            <span>万円</span>
            <small>管理費・共益費 {yen(p.fee)}</small>
          </p>
          <p className="dep-line">
            敷金 {depositLabel(p.deposit)} ／ 礼金 {depositLabel(p.keyMoney)}
          </p>
        </div>

        {p.url && (
          <a className="btn ghost source-link" href={p.url} target="_blank" rel="noopener noreferrer">
            {site}で写真・詳細を見る
            <Icon name="right" size={16} />
          </a>
        )}

        <RoomReview p={p} listings={listings} state={state} c={c} onOpen={onOpenRoom} />

        <section className="box">
          <h4>ふたりの通勤時間</h4>
          {commuteRow('A', c.commuteA?.station, hit.a, c.commuteA?.max)}
          {commuteRow('B', c.commuteB?.station, hit.b, c.commuteB?.max)}
          <p className="hint">駅徒歩＋乗車・乗り換え時間の概算です。正確な時間はGoogleマップで、到着時刻を指定して確かめてください。</p>
        </section>

        {p.address && (
          <section className="box room-map">
            <h4>地図</h4>
            <Suspense fallback={<div className="map-canvas" />}>
              <RoomMap p={p} commute={commute} nearby={nearby} />
            </Suspense>
            <div className="map-links">
              <a className="map-route" href={officeRouteUrl(p.address, OFFICE)} target="_blank" rel="noopener noreferrer">
                会社までの経路をGoogleマップで見る
                <Icon name="right" size={14} />
              </a>
              <a className="map-route" href={placeMapUrl(p.address)} target="_blank" rel="noopener noreferrer">
                Googleマップで開く
                <Icon name="right" size={14} />
              </a>
            </div>
          </section>
        )}

        {nearby && p.address && <NearbyPlaces roomId={p.id} address={p.address} />}

        <section>
          <h4>物件概要</h4>
          <dl className="specs">
            <dt>間取り</dt>
            <dd>{p.layoutLabel}</dd>
            <dt>専有面積</dt>
            <dd>{p.area}㎡</dd>
            <dt>築年数</dt>
            <dd>{ageLabel(p.age)}</dd>
            <dt>階</dt>
            <dd>{p.type === 'house' ? floorLabel(p) : `${floorLabel(p)} / ${p.floors}階建`}</dd>
            {direction && (
              <>
                <dt>向き</dt>
                <dd>{direction}</dd>
              </>
            )}
            <dt>建物</dt>
            <dd>
              {TYPE_LABEL[p.type]}
              {structure && `（${structure}）`}
            </dd>
            <dt>所在地</dt>
            <dd>{p.address}</dd>
            <dt>交通</dt>
            <dd>
              {p.access.map((a) => (
                <div key={`${a.line}-${a.station}`}>
                  <AccessLine a={a} />
                </div>
              ))}
            </dd>
            <dt>入居</dt>
            <dd>{detail?.moveIn ?? p.moveIn ?? (features.has('now') ? '即入居可' : '詳細ページで確認')}</dd>
            {extra.map(
              ([label, value]) =>
                value && (
                  <div className="specs-row" key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ),
            )}
            {listed && (
              <>
                <dt>情報</dt>
                <dd>{listed}</dd>
              </>
            )}
          </dl>
          {state.status === 'loading' && <p className="hint">二人入居の可否・設備などを取得しています…</p>}
          {state.status === 'error' && (
            <p className="hint">詳細を取得できませんでした。二人入居の可否や設備は{site}のページで確認してください。</p>
          )}
        </section>

        <section>
          <h4>初期費用の目安</h4>
          <table className="cost">
            <tbody>
              {cost.items.map(([label, amount]) => (
                <tr key={label}>
                  <th>{label}</th>
                  <td>{amount === 0 ? 'なし' : `${amount.toLocaleString('ja-JP')}円`}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>合計</th>
                <td>約{man(cost.total)}万円</td>
              </tr>
            </tfoot>
          </table>
          <p className="hint">一般的な条件での概算です。実際の費用は契約内容によって変わります。</p>
        </section>

        {(features.size > 0 || detail?.equipment) && (
          <section>
            <h4>設備・条件</h4>
            {FEATURE_GROUPS.map((g) => {
              const items = g.items.filter(([id]) => features.has(id));
              if (!items.length) return null;
              return (
                <div className="feature-group" key={g.title}>
                  <span>{g.title}</span>
                  <ul className="tags">
                    {items.map(([id, label]) => (
                      <li key={id}>{label}</li>
                    ))}
                  </ul>
                </div>
              );
            })}
            {detail?.equipment && <p className="equipment">{detail.equipment}</p>}
          </section>
        )}

        <p className="data-note">掲載元の情報をもとに表示しています。最新の募集状況・条件は必ず{site}のページで確認してください。</p>
      </div>
    </Sheet>
  );
}
