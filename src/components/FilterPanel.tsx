import { useMemo, useState } from 'react';
import { dataset } from '../data/dataset';
import { COST_FEATURES, FEATURE_GROUPS, FEATURE_LABEL, SOURCE_LABEL } from '../data/properties';
import {
  AGE_STEPS,
  AREA_STEPS,
  COMMUTE_STEPS,
  LAYOUT_OPTIONS,
  NEW_STEPS,
  RENT_STEPS,
  SOURCE_OPTIONS,
  STRUCT_OPTIONS,
  TYPE_OPTIONS,
  WALK_STEPS,
  WHO_LABEL,
  normalize,
  type Commute,
  type Conditions,
  type Who,
} from '../lib/conditions';
import { Icon } from './Icon';

interface Props {
  c: Conditions;
  onChange: (next: Conditions) => void;
  onPickCommute: (who: Who) => void;
  onPickLocation: (tab: 'area' | 'line') => void;
  /** 条件の履歴を開く（共有ボードを使っているときだけ渡す） */
  onHistory?: () => void;
  /** 保存した条件を開く */
  onSaved?: () => void;
  /** 保存した条件の数 */
  savedCount?: number;
}

function toggled<T>(list: T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

function Chip({ on, onClick, pending = false, children }: { on: boolean; onClick: () => void; pending?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" className={`chip${on ? ' on' : ''}${pending ? ' pending' : ''}`} aria-pressed={on} onClick={onClick}>
      {on && <Icon name="check" size={15} />}
      {children}
      {pending && <small>準備中</small>}
    </button>
  );
}

function NumSelect(props: {
  label: string;
  value: number | null;
  steps: number[];
  empty: string;
  format: (n: number) => string;
  onChange: (v: number | null) => void;
}) {
  return (
    <select
      className="sel"
      aria-label={props.label}
      value={props.value ?? ''}
      onChange={(e) => props.onChange(e.target.value === '' ? null : Number(e.target.value))}
    >
      <option value="">{props.empty}</option>
      {props.steps.map((n) => (
        <option key={n} value={n}>
          {props.format(n)}
        </option>
      ))}
    </select>
  );
}

/** 通勤先 1 人分の行。クイックスタートと絞り込みの両方で使う。 */
export function CommuteRow(props: {
  who: Who;
  value: Commute | null;
  onPick: () => void;
  onChange: (v: Commute | null) => void;
}) {
  const { who, value } = props;
  return (
    <div className="commute-row">
      <span className={`who-badge ${who.toLowerCase()}`}>{who}</span>
      <button type="button" className={value ? 'station-btn set' : 'station-btn'} onClick={props.onPick}>
        <Icon name="train" size={18} />
        <span>{value ? `${value.station}駅` : `${WHO_LABEL[who]}の通勤先を選ぶ`}</span>
        <Icon name="right" size={16} />
      </button>
      {value && (
        <>
          <NumSelect
            label={`${WHO_LABEL[who]}の通勤時間の上限`}
            value={value.max}
            steps={COMMUTE_STEPS}
            empty="時間指定なし"
            format={(n) => `${n}分以内`}
            onChange={(max) => props.onChange({ ...value, max })}
          />
          <button type="button" className="icon-btn" aria-label={`${WHO_LABEL[who]}の通勤先を解除`} onClick={() => props.onChange(null)}>
            <Icon name="close" size={18} />
          </button>
        </>
      )}
    </div>
  );
}

export function FilterPanel({ c, onChange, onPickCommute, onPickLocation, onHistory, onSaved, savedCount = 0 }: Props) {
  const set = (patch: Partial<Conditions>) => onChange(normalize({ ...c, ...patch }));
  const { caps, scope } = dataset();
  // このデータで絞り込めるこだわり条件と、これから絞り込めるようになる条件（準備中）を出す
  const groups = FEATURE_GROUPS.map((g) => ({ ...g, items: g.items.filter(([id]) => caps.features.has(id) || caps.pending.has(id)) })).filter(
    (g) => g.items.length > 0,
  );
  const popular = groups[0];
  const others = groups.slice(1);
  const otherIds = others.flatMap((g) => g.items.map(([id]) => id));
  const fixed = scope?.conditions.features ?? [];
  // データに入っている掲載元（2 つ以上あるときだけ、掲載元で絞り込めるようにする）
  const data = dataset();
  const sources = useMemo(() => {
    const present = new Set(data.properties.map((p) => p.source));
    return SOURCE_OPTIONS.filter((s) => present.has(s));
  }, [data]);
  const hasDroom = sources.includes('droom');
  const otherSites = sources.filter((s) => s !== 'suumo').map((s) => SOURCE_LABEL[s]);
  // 調べる予定の設備のうち、まだ取得が終わっていないものがある
  const pendingScan = caps.pending.size > 0;
  // 準備中の条件があるうちは、選んでもらいやすいように最初からすべて見せる
  const [showAll, setShowAll] = useState(() => caps.pending.size > 0 || c.features.some((f) => otherIds.includes(f)));

  const featureChips = (items: [string, string][]) => (
    <div className="chips">
      {items.map(([id, label]) => (
        <Chip key={id} on={c.features.includes(id)} pending={caps.pending.has(id)} onClick={() => set({ features: toggled(c.features, id) })}>
          {label}
        </Chip>
      ))}
    </div>
  );

  return (
    <div className="filter">
      {onSaved && (
        <section className="fsec" id="sec-saved">
          <button type="button" className="station-btn" onClick={onSaved}>
            <Icon name="bookmark" size={18} />
            <span>保存した条件{savedCount > 0 && `（${savedCount}）`}</span>
            <small>いまの条件を保存</small>
            <Icon name="right" size={16} />
          </button>
        </section>
      )}

      <section className="fsec" id="sec-commute">
        <h3>ふたりの通勤先</h3>
        <p className="hint">職場や学校の最寄り駅を入れると、それぞれの通勤時間で絞り込めます。</p>
        <CommuteRow who="A" value={c.commuteA} onPick={() => onPickCommute('A')} onChange={(v) => set({ commuteA: v })} />
        <CommuteRow who="B" value={c.commuteB} onPick={() => onPickCommute('B')} onChange={(v) => set({ commuteB: v })} />
      </section>

      <section className="fsec" id="sec-location">
        <h3>エリア・沿線</h3>
        <div className="loc-buttons">
          <button type="button" className="station-btn" onClick={() => onPickLocation('area')}>
            <Icon name="pin" size={18} />
            <span>エリアから選ぶ</span>
            <Icon name="right" size={16} />
          </button>
          <button type="button" className="station-btn" onClick={() => onPickLocation('line')}>
            <Icon name="train" size={18} />
            <span>沿線・駅から選ぶ</span>
            <Icon name="right" size={16} />
          </button>
        </div>
        {(c.areas.length > 0 || c.stations.length > 0) && (
          <div className="picked">
            {c.areas.map((a) => (
              <button key={a} type="button" className="picked-chip" onClick={() => set({ areas: c.areas.filter((x) => x !== a) })}>
                {a}
                <Icon name="close" size={14} />
              </button>
            ))}
            {c.stations.map((s) => (
              <button key={s} type="button" className="picked-chip" onClick={() => set({ stations: c.stations.filter((x) => x !== s) })}>
                {s}駅
                <Icon name="close" size={14} />
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="fsec" id="sec-rent">
        <h3>賃料</h3>
        <div className="range-row">
          <NumSelect label="賃料の下限" value={c.rentMin} steps={RENT_STEPS} empty="下限なし" format={(n) => `${n}万円`} onChange={(v) => set({ rentMin: v })} />
          <span aria-hidden="true">〜</span>
          <NumSelect label="賃料の上限" value={c.rentMax} steps={RENT_STEPS} empty="上限なし" format={(n) => `${n}万円`} onChange={(v) => set({ rentMax: v })} />
        </div>
        <div className="checks">
          <label className="check">
            <input type="checkbox" checked={c.inclFee} onChange={(e) => set({ inclFee: e.target.checked })} />
            管理費・共益費込み
          </label>
          {COST_FEATURES.filter(([id]) => caps.features.has(id)).map(([id, label]) => (
            <label className="check" key={id}>
              <input type="checkbox" checked={c.features.includes(id)} onChange={() => set({ features: toggled(c.features, id) })} />
              {label}
            </label>
          ))}
        </div>
      </section>

      <section className="fsec" id="sec-layout">
        <h3>間取り</h3>
        <div className="chips">
          {LAYOUT_OPTIONS.map((o) => (
            <Chip key={o.id} on={c.layouts.includes(o.id)} onClick={() => set({ layouts: toggled(c.layouts, o.id) })}>
              {o.label}
            </Chip>
          ))}
        </div>
      </section>

      <section className="fsec" id="sec-walk">
        <h3>駅徒歩</h3>
        <div className="chips">
          <Chip on={c.walk === null} onClick={() => set({ walk: null })}>
            指定なし
          </Chip>
          {WALK_STEPS.map((n) => (
            <Chip key={n} on={c.walk === n} onClick={() => set({ walk: n })}>
              {n}分以内
            </Chip>
          ))}
        </div>
      </section>

      <section className="fsec" id="sec-area">
        <h3>専有面積</h3>
        <div className="range-row">
          <NumSelect label="専有面積の下限" value={c.areaMin} steps={AREA_STEPS} empty="下限なし" format={(n) => `${n}㎡`} onChange={(v) => set({ areaMin: v })} />
          <span aria-hidden="true">〜</span>
          <NumSelect label="専有面積の上限" value={c.areaMax} steps={AREA_STEPS} empty="上限なし" format={(n) => `${n}㎡`} onChange={(v) => set({ areaMax: v })} />
        </div>
      </section>

      <section className="fsec" id="sec-age">
        <h3>築年数</h3>
        <div className="chips">
          <Chip on={c.age === null} onClick={() => set({ age: null })}>
            指定なし
          </Chip>
          {AGE_STEPS.map((n) => (
            <Chip key={n} on={c.age === n} onClick={() => set({ age: n })}>
              {n === 0 ? '新築' : `${n}年以内`}
            </Chip>
          ))}
        </div>
      </section>

      <section className="fsec" id="sec-building">
        <h3>建物の種類</h3>
        <div className="chips">
          {TYPE_OPTIONS.map((o) => (
            <Chip key={o.id} on={c.types.includes(o.id)} onClick={() => set({ types: toggled(c.types, o.id) })}>
              {o.label}
            </Chip>
          ))}
        </div>
        {caps.structure && (
          <>
            <h4>建物構造</h4>
            <p className="hint">鉄筋系は RC・SRC（鉄筋コンクリートなど）、鉄骨系は鉄骨・軽量鉄骨です。</p>
            <div className="chips">
              {STRUCT_OPTIONS.map((o) => (
                <Chip key={o.id} on={c.structures.includes(o.id)} onClick={() => set({ structures: toggled(c.structures, o.id) })}>
                  {o.label}
                </Chip>
              ))}
            </div>
          </>
        )}
      </section>

      <section className="fsec" id="sec-two">
        <label className="switch-row">
          <span>
            <b>{caps.twoOkComplete ? '二人入居可の物件だけ' : '二人入居不可の物件を除く'}</b>
            <small>
              {caps.twoOkComplete ? '同棲できる物件に絞り込みます' : '可否は物件を開くと確認されます。未確認の物件は残します'}
            </small>
          </span>
          <input type="checkbox" className="switch" checked={c.twoOnly} onChange={(e) => set({ twoOnly: e.target.checked })} />
        </label>
      </section>

      {sources.length > 1 && (
        <section className="fsec" id="sec-source">
          <h3>掲載元</h3>
          <div className="chips">
            <Chip on={c.sources.length === 0} onClick={() => set({ sources: [] })}>
              指定なし
            </Chip>
            {sources.map((s) => (
              <Chip key={s} on={c.sources.includes(s)} onClick={() => set({ sources: toggled(c.sources, s) })}>
                {SOURCE_LABEL[s]}
              </Chip>
            ))}
          </div>
          {sources.includes('suumo') && otherSites.length > 0 && (
            <label className="switch-row source-only">
              <span>
                <b>SUUMO に載っていない部屋だけ</b>
                <small>{otherSites.join('・')}にしか無い部屋に絞り込みます</small>
              </span>
              <input type="checkbox" className="switch" checked={c.offSuumo} onChange={(e) => set({ offSuumo: e.target.checked })} />
            </label>
          )}
        </section>
      )}

      <section className="fsec" id="sec-features">
        <h3>こだわり条件</h3>
        {pendingScan && (
          <p className="hint">
            「準備中」の条件も、いまのうちに選んでおけます（ふたりの条件として保存されます）。物件の情報を取得し終えた条件から、順に絞り込みに反映されます。
          </p>
        )}
        {popular && (
          <>
            <h4>{popular.title}</h4>
            {featureChips(popular.items)}
          </>
        )}
        {others.length > 0 &&
          (showAll ? (
            others.map((g) => (
              <div key={g.title}>
                <h4>{g.title}</h4>
                {featureChips(g.items)}
              </div>
            ))
          ) : (
            <button type="button" className="more-btn" onClick={() => setShowAll(true)}>
              <Icon name="plus" size={16} />
              すべてのこだわり条件を見る
            </button>
          ))}
        {scope && (
          <p className="hint scope-note">
            {fixed.length > 0 && <>取得時の条件：{fixed.map((f) => FEATURE_LABEL.get(f) ?? f).join('・')}。</>}
            {fixed.includes('bt') && hasDroom && <>D-ROOM の物件は設備欄に「バス・トイレ別」の記載がないことが多いため、記載がなくても含めています。</>}
            設備の情報は、SUUMO の検索結果と各サイトの詳細ページをもとにしています。
          </p>
        )}
      </section>

      {caps.newDays && (
      <section className="fsec" id="sec-new">
        <h3>情報の新しさ</h3>
        <div className="chips">
          <Chip on={c.newDays === null} onClick={() => set({ newDays: null })}>
            指定なし
          </Chip>
          {NEW_STEPS.map((n) => (
            <Chip key={n} on={c.newDays === n} onClick={() => set({ newDays: n })}>
              {n === 1 ? '本日の新着' : `${n}日以内`}
            </Chip>
          ))}
        </div>
      </section>
      )}

      {onHistory && (
        <section className="fsec" id="sec-history">
          <h3>条件の履歴</h3>
          <p className="hint">この条件はふたりで共有しています。どちらかが変えた内容は履歴に残り、前の条件に戻せます。</p>
          <button type="button" className="station-btn" onClick={onHistory}>
            <span>これまでの条件を見る</span>
            <Icon name="right" size={16} />
          </button>
        </section>
      )}
    </div>
  );
}
