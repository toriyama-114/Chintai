import { FEATURE_GROUPS, TYPE_LABEL, type Property } from '../data/properties';
import {
  ageLabel,
  annotate,
  initialCost,
  man,
  monthsLabel,
  splitRent,
  yen,
  WHO_LABEL,
  type Conditions,
  type Who,
} from '../lib/conditions';
import { NOW_YEAR } from '../data/properties';
import { FloorPlan } from './FloorPlan';
import { Icon } from './Icon';
import { AccessLine } from './PropertyCard';
import { Sheet } from './Sheet';

interface Props {
  p: Property;
  c: Conditions;
  fav: boolean;
  onFav: () => void;
  onShare: () => void;
  onSplit: (split: number) => void;
  onPickCommute: (who: Who) => void;
  onClose: () => void;
}

function listedLabel(daysAgo: number): string {
  if (daysAgo === 0) return '本日公開';
  return `${daysAgo}日前に公開`;
}

export function PropertyDetail({ p, c, fav, onFav, onShare, onSplit, onPickCommute, onClose }: Props) {
  const hit = annotate(p, c);
  const share = splitRent(p, c.split);
  const cost = initialCost(p);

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
    const over = max != null && minutes > max;
    return (
      <div className="commute-bar">
        <div className="commute-bar-head">
          <span className={`who-badge ${cls}`}>{who}</span>
          <span className="commute-dest">{station}駅まで</span>
          <b>{Number.isFinite(minutes) ? `約${minutes}分` : '—'}</b>
        </div>
        <div className="bar">
          <i className={cls} style={{ width: `${Math.min(100, (minutes / 75) * 100)}%` }} />
        </div>
        {over && <p className="warn">設定した上限（{max}分）を超えています</p>}
      </div>
    );
  };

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
          <button type="button" className="btn primary" onClick={onShare}>
            <Icon name="share" />
            この部屋を共有
          </button>
        </div>
      }
    >
      <div className="detail">
        <div className="detail-plan">
          <FloorPlan p={p} />
          <span className="plan-note">間取りイメージ</span>
        </div>

        <div className="detail-title">
          <div className="badges">
            {p.daysAgo <= 3 && <span className="new-badge static">NEW</span>}
            {p.twoOk ? <span className="tag-two">二人入居可</span> : <span className="tag-warn">二人入居は要相談</span>}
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
            敷金 {monthsLabel(p.deposit)} ／ 礼金 {monthsLabel(p.keyMoney)}
          </p>
        </div>

        <section className="box">
          <h4>ふたりの家賃負担（月額・管理費込み）</h4>
          <div className="split-result">
            <div className="a">
              <span>Aさん {c.split}%</span>
              <b>{share.a.toLocaleString('ja-JP')}円</b>
            </div>
            <div className="b">
              <span>Bさん {100 - c.split}%</span>
              <b>{share.b.toLocaleString('ja-JP')}円</b>
            </div>
          </div>
          <input
            className="split-range"
            type="range"
            min={30}
            max={70}
            step={5}
            value={c.split}
            aria-label="Aさんの負担割合"
            style={{ ['--pos' as string]: `${((c.split - 30) / 40) * 100}%` }}
            onChange={(e) => onSplit(Number(e.target.value))}
          />
        </section>

        <section className="box">
          <h4>ふたりの通勤時間</h4>
          {commuteRow('A', c.commuteA?.station, hit.a, c.commuteA?.max)}
          {commuteRow('B', c.commuteB?.station, hit.b, c.commuteB?.max)}
          <p className="hint">駅徒歩＋乗車・乗り換え時間の概算です。</p>
        </section>

        <section>
          <h4>物件概要</h4>
          <dl className="specs">
            <dt>間取り</dt>
            <dd>{p.layout}</dd>
            <dt>専有面積</dt>
            <dd>{p.area}㎡</dd>
            <dt>築年数</dt>
            <dd>
              {ageLabel(p.age)}（{NOW_YEAR - p.age}年築）
            </dd>
            <dt>階</dt>
            <dd>{p.type === 'house' ? `${p.floors}階建` : `${p.floor}階 / ${p.floors}階建`}</dd>
            <dt>向き</dt>
            <dd>{p.direction}</dd>
            <dt>建物</dt>
            <dd>
              {TYPE_LABEL[p.type]}（{p.structure}）
            </dd>
            <dt>所在地</dt>
            <dd>{p.address}</dd>
            <dt>交通</dt>
            <dd>
              {p.access.map((a) => (
                <div key={a.station}>
                  <AccessLine {...a} />
                </div>
              ))}
            </dd>
            <dt>入居</dt>
            <dd>{p.features.includes('now') ? '即入居可' : '要相談'}</dd>
            <dt>情報</dt>
            <dd>{listedLabel(p.daysAgo)}</dd>
          </dl>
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
              <tr className="per-person">
                <th>ふたりで割ると</th>
                <td>ひとり約{man(cost.total / 2)}万円</td>
              </tr>
            </tfoot>
          </table>
          <p className="hint">一般的な条件での概算です。実際の費用は契約内容によって変わります。</p>
        </section>

        <section>
          <h4>設備・条件</h4>
          {FEATURE_GROUPS.map((g) => {
            const items = g.items.filter(([id]) => p.features.includes(id));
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
        </section>

        <p className="sample-note">この物件は動作確認用のサンプルデータで、実在する物件ではありません。</p>
      </div>
    </Sheet>
  );
}
