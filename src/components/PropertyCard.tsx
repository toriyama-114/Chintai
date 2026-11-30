import { FEATURE_LABEL, type Property } from '../data/properties';
import { LINE_BY_ID } from '../data/stations';
import { ageLabel, man, monthsLabel, splitRent, yen, type Conditions, type Hit } from '../lib/conditions';
import { FloorPlan } from './FloorPlan';
import { Icon } from './Icon';

const HIGHLIGHTS = ['bt', 'sink', 'al', 'reheat', 'pet', 'box', 'counter', 'wic', 'corner', 'south', 'net'];

function cardTags(p: Property, c: Conditions): string[] {
  const chosen = c.features.filter((f) => p.features.includes(f) && f !== 'nodep' && f !== 'nokey');
  const rest = HIGHLIGHTS.filter((f) => p.features.includes(f) && !chosen.includes(f));
  return [...chosen, ...rest].slice(0, 3).map((f) => FEATURE_LABEL.get(f) ?? f);
}

export function AccessLine({ line, station, walk }: { line: string; station: string; walk: number }) {
  const l = LINE_BY_ID.get(line);
  return (
    <span className="access-line">
      <i className="line-dot" style={{ background: l?.color }} />
      {l?.short} <b>{station}</b>駅 徒歩{walk}分
    </span>
  );
}

export function CommuteBadges({ hit, c }: { hit: Hit; c: Conditions }) {
  if (hit.a === null && hit.b === null) return null;
  const fmt = (m: number) => (Number.isFinite(m) ? `${m}分` : '—');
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
  const share = splitRent(p, c.split);
  const acc = p.access[0];

  return (
    <article className="card">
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
          <FloorPlan p={p} compact />
          <span className="thumb-layout">{p.layout}</span>
          {p.daysAgo <= 3 && <span className="new-badge">NEW</span>}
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
          <p className="per">
            {c.split === 50 ? (
              <>ひとり約 <b>{man(share.a)}</b>万円</>
            ) : (
              <>
                A <b>{man(share.a)}</b>万 ・ B <b>{man(share.b)}</b>万
              </>
            )}
            <span>（管理費込み）</span>
          </p>
          <p className="spec">
            {p.area}㎡・{ageLabel(p.age)}・{p.floor}階
            <span className="dep">
              敷 {monthsLabel(p.deposit)} / 礼 {monthsLabel(p.keyMoney)}
            </span>
          </p>
          <p className="access">
            <AccessLine {...acc} />
          </p>
          <CommuteBadges hit={hit} c={c} />
          <ul className="tags">
            {p.twoOk && <li className="two">二人入居可</li>}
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
