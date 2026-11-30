import { useState } from 'react';
import { FEATURE_LABEL, type Access, type Property } from '../data/properties';
import { lineByName } from '../data/stations';
import { accessLabel, ageLabel, depositLabel, floorLabel, man, yen, type Conditions, type Hit } from '../lib/conditions';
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

export function CommuteBadges({ hit, c }: { hit: Hit; c: Conditions }) {
  if (hit.a === null && hit.b === null) return null;
  const fmt = (m: number) => (Number.isFinite(m) ? `${m}分` : '不明');
  return (
    <p className="commute">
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
  onFav: () => void;
  onOpen: () => void;
}

export function PropertyCard({ hit, c, href, fav, onFav, onOpen }: Props) {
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
          <CommuteBadges hit={hit} c={c} />
          <ul className="tags">
            {p.twoOk === true && <li className="two">二人入居可</li>}
            {p.twoOk === false && <li className="no">二人入居不可</li>}
            {p.source === 'droom' && <li className="src">D-ROOM</li>}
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
    </article>
  );
}
