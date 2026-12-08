import { useState } from 'react';
import { FEATURE_LABEL, SOURCE_LABEL, type Access, type Property } from '../data/properties';
import { lineByName } from '../data/stations';
import { accessLabel, ageLabel, depositLabel, floorLabel, man, yen, type Conditions, type Hit } from '../lib/conditions';
import { officeMinutes } from '../lib/office';
import { FloorPlan } from './FloorPlan';
import { Icon } from './Icon';

const HIGHLIGHTS = ['bt', 'sink', 'al', 'reheat', 'pet', 'box', 'counter', 'wic', 'corner', 'south', 'net'];

function cardTags(p: Property, c: Conditions): string[] {
  const chosen = c.features.filter((f) => p.features.includes(f) && f !== 'nodep' && f !== 'nokey');
  const rest = HIGHLIGHTS.filter((f) => p.features.includes(f) && !chosen.includes(f));
  return [...chosen, ...rest].slice(0, 3).map((f) => FEATURE_LABEL.get(f) ?? f);
}

export function AccessLine({ a }: { a: Access }) {
  return (
    <span className="access-line">
      <i className="line-dot" style={{ background: lineByName(a.line)?.color ?? '#b9b2a8' }} />
      {a.line} <b>{a.station}</b>駅 {accessLabel(a)}
    </span>
  );
}

/** 間取り図。実データなら掲載元の画像、無ければ間取りから描いたイメージ。 */
export function PlanImage({ p, compact = false }: { p: Property; compact?: boolean }) {
  const [failed, setFailed] = useState(false);
  const src = p.plan ?? p.image;
  if (!src || failed) return <FloorPlan p={p} compact={compact} />;
  return (
    <img
      className="plan-img"
      src={src}
      alt={`${p.layoutLabel}の間取り図`}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

/**
 * カードの通勤時間。ふたりの通勤先（設定したとき）と、office を渡したときは会社まで（八丁堀。lib/office.ts）。
 * 会社までは「家→駅の徒歩＋乗車・乗り換え＋駅→会社の徒歩」の概算で、詳細画面の経路と同じ分数。
 */
export function CommuteBadges({ hit, c, office = false }: { hit: Hit; c: Conditions; office?: boolean }) {
  const toOffice = office ? officeMinutes(hit.p) : null;
  if (hit.a === null && hit.b === null && !office) return null;
  const fmt = (m: number) => (Number.isFinite(m) ? `${m}分` : '不明');
  return (
    <p className="commute">
      {office && (
        <span className="who office">
          <Icon name="train" size={13} />
          {toOffice === null ? '会社まで 不明' : `会社まで約${toOffice}分`}
        </span>
      )}
      {hit.a !== null && c.commuteA && (
        <span className="who a">
          <b>A</b>
          {c.commuteA.station}まで{fmt(hit.a)}
        </span>
      )}
      {hit.b !== null && c.commuteB && (
        <span className="who b">
          <b>B</b>
          {c.commuteB.station}まで{fmt(hit.b)}
        </span>
      )}
    </p>
  );
}

interface Props {
  hit: Hit;
  c: Conditions;
  href: string;
  fav: boolean;
  /** 内見予定の印が付いているか（お気に入りとは別の印） */
  visit: boolean;
  /** 会社までの通勤時間を出すか（お気に入りとドラフトの一覧と、会社まで近い順に並べたとき） */
  office?: boolean;
  onFav: () => void;
  onVisit: () => void;
  onOpen: () => void;
}

export function PropertyCard({ hit, c, href, fav, visit, office = false, onFav, onVisit, onOpen }: Props) {
  const p = hit.p;

  return (
    <article className={`card ${p.source}`}>
      <a
        className="card-link"
        href={href}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          onOpen();
        }}
      >
        <div className="thumb">
          <PlanImage p={p} compact />
          <span className="thumb-layout">{p.layoutLabel}</span>
          {p.daysAgo !== null && p.daysAgo <= 3 && <span className="new-badge">NEW</span>}
        </div>
        <div className="card-body">
          <h3 className="card-name">
            {p.name}
            {p.room && <small> {p.room}</small>}
          </h3>
          <p className="rent">
            <b>{man(p.rent)}</b>
            <span>万円</span>
            <small>管理費 {yen(p.fee)}</small>
          </p>
          <p className="spec">
            {p.area}㎡・{ageLabel(p.age)}・{floorLabel(p)}
            <span className="dep">
              敷 {depositLabel(p.deposit)} / 礼 {depositLabel(p.keyMoney)}
            </span>
          </p>
          <p className="access">
            <AccessLine a={p.access[0]} />
          </p>
          <CommuteBadges hit={hit} c={c} office={office} />
          <ul className="tags">
            {visit && <li className="visit">内見予定</li>}
            {p.twoOk === true && <li className="two">二人入居可</li>}
            {p.twoOk === false && <li className="no">二人入居不可</li>}
            {p.source !== 'suumo' && <li className="src">{SOURCE_LABEL[p.source]}</li>}
            {cardTags(p, c).map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      </a>
      <button
        type="button"
        className={fav ? 'fav on' : 'fav'}
        aria-pressed={fav}
        aria-label={fav ? `${p.name}をお気に入りから外す` : `${p.name}をお気に入りに追加`}
        onClick={onFav}
      >
        <Icon name="heart" size={22} filled={fav} />
      </button>
      <button
        type="button"
        className={visit ? 'visit-mark on' : 'visit-mark'}
        aria-pressed={visit}
        aria-label={visit ? `${p.name}の内見予定を外す` : `${p.name}を内見予定に入れる`}
        title={visit ? '内見予定を外す' : '内見予定に入れる'}
        onClick={onVisit}
      >
        <Icon name={visit ? 'calendar-check' : 'calendar'} size={21} />
      </button>
    </article>
  );
}
