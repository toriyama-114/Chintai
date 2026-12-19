// 「費用」タブ: お気に入りと内見予定の部屋に 2 年間住んだときの費用を、安い順に並べて比べる。
// 計算は lib/sim.ts。
import { useEffect, useId, useMemo, useState } from 'react';
import type { Property } from '../data/properties';
import { man } from '../lib/conditions';
import {
  BROKER_MONTHS,
  CUSTOM_DEFAULTS,
  DEPOSIT_BACK,
  DEPOSIT_MONTHS,
  GUARANTEE_RATES,
  SIM_DEFAULTS,
  SIM_GROUP_LABEL,
  SIM_MAX_YEN,
  SIM_MONTHS,
  customToRoom,
  simulate,
  useSim,
  type CustomRoom,
  type SimGroup,
  type SimResult,
  type SimSettings,
} from '../lib/sim';
import { Icon } from './Icon';

interface Props {
  /** 比べる部屋（お気に入りと内見予定） */
  rooms: Property[];
  visitIds: string[];
  /** PC の広い画面か（計算の前提を、はじめから開いておく） */
  wide: boolean;
  onOpen: (id: string) => void;
  onSearch: () => void;
}

interface Row {
  key: string;
  /** 物件データにある部屋の ID。自分で入力した部屋は null */
  id: string | null;
  name: string;
  spec: string;
  visit: boolean;
  result: SimResult;
}

/** 棒グラフと内訳に出す順（いちばん大きい家賃を左端にそろえて、部屋どうしを比べやすくする） */
const GROUPS: SimGroup[] = ['rent', 'initial', 'other'];

const manYen = (n: number) => `${man(n)}万円`;

function yenText(n: number): string {
  if (n === 0) return 'なし';
  return `${n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('ja-JP')}円`;
}

const monthsLabel = (m: number) => (m === 0 ? 'なし' : `${m}ヶ月分`);

function settingsSummary(s: SimSettings): string {
  return [
    `仲介手数料 ${s.brokerMonths ? `${s.brokerMonths}ヶ月分` : 'なし'}`,
    `保証会社 ${s.guaranteeRate ? `${s.guaranteeRate}%` : 'なし'}`,
    `火災保険 ${s.insurance ? manYen(s.insurance) : 'なし'}`,
  ].join('・');
}

/** 金額の入力欄。scale を渡すと、その単位（万円なら 10000）で入力する */
function NumField(props: { label: string; unit: string; value: number; scale?: number; step?: number; hint?: string; onChange: (yen: number) => void }) {
  const { label, unit, value, scale = 1, step = 1000, hint, onChange } = props;
  const toYen = (text: string) => Math.min(SIM_MAX_YEN, Math.max(0, Math.round((Number(text) || 0) * scale)));
  const [text, setText] = useState(String(value / scale));

  // 「はじめの値に戻す」などで外から値が変わったら、入力欄も合わせる（入力の途中の文字は書き換えない）
  useEffect(() => {
    setText((cur) => (Number(cur) >= 0 && Number(cur) * scale <= SIM_MAX_YEN && toYen(cur) === value ? cur : String(value / scale)));
  }, [value, scale]);

  return (
    <label className="sim-field">
      <span>{label}</span>
      <span className="sim-num">
        <input
          type="number"
          inputMode={scale === 1 ? 'numeric' : 'decimal'}
          min={0}
          step={step}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            onChange(toYen(e.target.value));
          }}
        />
        <i>{unit}</i>
      </span>
      {hint && <small>{hint}</small>}
    </label>
  );
}

function SelectField(props: { label: string; value: number; options: [number, string][]; hint?: string; wide?: boolean; onChange: (v: number) => void }) {
  return (
    <label className={props.wide ? 'sim-field wide' : 'sim-field'}>
      <span>{props.label}</span>
      <select className="sel" value={props.value} onChange={(e) => props.onChange(Number(e.target.value))}>
        {props.options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
      {props.hint && <small>{props.hint}</small>}
    </label>
  );
}

/** 合計の内訳を、まとまりごとの色で分けた棒（長さは、いちばん高い部屋を 100% とした割合） */
function Bar({ result, max }: { result: SimResult; max: number }) {
  const parts = GROUPS.filter((g) => result.groups[g] > 0);
  return (
    <div className="sim-track" role="img" aria-label={parts.map((g) => `${SIM_GROUP_LABEL[g]} ${manYen(result.groups[g])}`).join('、')}>
      <div className="sim-bar" style={{ width: `${max > 0 ? (result.total / max) * 100 : 0}%` }}>
        {parts.map((g) => (
          <i key={g} className={g} style={{ flexGrow: result.groups[g] }} title={`${SIM_GROUP_LABEL[g]}: ${yenText(result.groups[g])}`} />
        ))}
      </div>
    </div>
  );
}

function Breakdown({ result }: { result: SimResult }) {
  return (
    <details className="sim-detail">
      <summary>
        内訳を見る
        <Icon name="down" size={16} />
      </summary>
      <table className="cost">
        {GROUPS.map((g) => (
          <tbody key={g}>
            <tr className="sim-group">
              <th>
                <i className={g} />
                {SIM_GROUP_LABEL[g]}
              </th>
              <td>{yenText(result.groups[g])}</td>
            </tr>
            {result.lines
              .filter((l) => l.group === g)
              .map((l) => (
                <tr key={l.label}>
                  <th>{l.label}</th>
                  <td>{yenText(l.amount)}</td>
                </tr>
              ))}
          </tbody>
        ))}
        <tfoot>
          <tr>
            <th>2年間の合計</th>
            <td>{yenText(result.total)}</td>
          </tr>
        </tfoot>
      </table>
    </details>
  );
}

export function CostSim({ rooms, visitIds, wide, onOpen, onSearch }: Props) {
  const [{ settings, custom }, setState] = useSim();
  const [openSettings, setOpenSettings] = useState(wide);
  const customHead = useId();

  const set = (patch: Partial<SimSettings>) => setState((cur) => ({ ...cur, settings: { ...cur.settings, ...patch } }));
  const setCustom = (patch: Partial<CustomRoom>) => setState((cur) => ({ ...cur, custom: { ...cur.custom, ...patch } }));
  const changed = (Object.keys(SIM_DEFAULTS) as (keyof SimSettings)[]).some((k) => settings[k] !== SIM_DEFAULTS[k]);

  const rows = useMemo(() => {
    const list: Row[] = rooms.map((p) => ({
      key: p.id,
      id: p.id,
      name: p.room ? `${p.name} ${p.room}` : p.name,
      spec: `${p.layoutLabel}・${p.area}㎡・${man(p.rent)}万円（管理費 ${p.fee ? `${p.fee.toLocaleString('ja-JP')}円` : 'なし'}）`,
      visit: visitIds.includes(p.id),
      result: simulate(p, settings),
    }));
    if (custom.on) {
      list.push({
        key: 'custom',
        id: null,
        name: '自分で入力した部屋',
        spec: `${man(custom.rent)}万円（管理費 ${custom.fee ? `${custom.fee.toLocaleString('ja-JP')}円` : 'なし'}）・敷金 ${monthsLabel(custom.depositMonths)}・礼金 ${monthsLabel(custom.keyMonths)}`,
        visit: false,
        result: simulate(customToRoom(custom), settings),
      });
    }
    return list.sort((a, b) => a.result.total - b.result.total || a.name.localeCompare(b.name, 'ja'));
  }, [rooms, visitIds, settings, custom]);

  const min = rows.length ? rows[0].result.total : 0;
  const max = rows.length ? rows[rows.length - 1].result.total : 0;

  return (
    <div className="sim">
      <div className="page-head">
        <h1>費用シミュレータ</h1>
        <p>
          お気に入りと内見予定の部屋に、2年間（{SIM_MONTHS}ヶ月）住んだときにかかる費用の概算です。合計の安い順に並べています。
        </p>
      </div>

      <div className="sim-body">
        <div className="sim-side">
          <details className="box sim-settings" open={openSettings} onToggle={(e) => setOpenSettings(e.currentTarget.open)}>
            <summary>
              <span>
                <b>計算の前提</b>
                <small>{settingsSummary(settings)}</small>
              </span>
              <Icon name="down" size={18} />
            </summary>
            <div className="sim-fields">
              <SelectField
                label="仲介手数料"
                wide
                value={settings.brokerMonths}
                options={BROKER_MONTHS.map((m) => [m, m ? `賃料の${m}ヶ月分＋税` : 'なし'])}
                onChange={(v) => set({ brokerMonths: v })}
              />
              <SelectField
                label="保証会社の初回利用料"
                wide
                value={settings.guaranteeRate}
                options={GUARANTEE_RATES.map((r) => [r, r ? `総賃料の${r}%` : '利用しない'])}
                onChange={(v) => set({ guaranteeRate: v })}
              />
              <NumField
                label="保証会社の更新料"
                unit="円／年"
                value={settings.guaranteeYearly}
                hint="保証会社を利用するときだけ、2年で1回分を数えます"
                onChange={(v) => set({ guaranteeYearly: v })}
              />
              <NumField label="火災保険料（2年分）" unit="円" value={settings.insurance} onChange={(v) => set({ insurance: v })} />
              <NumField label="鍵交換費用" unit="円" value={settings.keyChange} onChange={(v) => set({ keyChange: v })} />
              <NumField label="引越し・家具など" unit="円" step={10000} value={settings.moving} onChange={(v) => set({ moving: v })} />
              <NumField
                label="月々のほかの費用"
                unit="円／月"
                value={settings.monthlyOther}
                hint="光熱費・ネットなど。入れると24ヶ月分を足します"
                onChange={(v) => set({ monthlyOther: v })}
              />
              <SelectField
                label="退去時に戻る敷金"
                wide
                value={settings.depositBack}
                options={DEPOSIT_BACK.map((r) => [r, r === 0 ? '見込まない' : r === 100 ? '全額が戻る' : `${r}%が戻る`])}
                hint="戻ると見込んだ分を、合計から引きます"
                onChange={(v) => set({ depositBack: v })}
              />
              {changed && (
                <button type="button" className="link-btn" onClick={() => set(SIM_DEFAULTS)}>
                  はじめの値に戻す
                </button>
              )}
            </div>
          </details>

          <section className="box sim-custom" aria-labelledby={customHead}>
            <label className="switch-row">
              <span>
                <b id={customHead}>載っていない部屋も比べる</b>
                <small>家賃などを自分で入力した部屋を、一覧に加えます</small>
              </span>
              <input type="checkbox" className="switch" checked={custom.on} onChange={(e) => setCustom({ on: e.target.checked })} />
            </label>
            {custom.on && (
              <div className="sim-fields">
                <NumField label="賃料" unit="万円" scale={10000} step={0.1} value={custom.rent} onChange={(v) => setCustom({ rent: v })} />
                <NumField label="管理費・共益費" unit="円／月" value={custom.fee} onChange={(v) => setCustom({ fee: v })} />
                <SelectField
                  label="敷金"
                  value={custom.depositMonths}
                  options={DEPOSIT_MONTHS.map((m) => [m, monthsLabel(m)])}
                  onChange={(v) => setCustom({ depositMonths: v })}
                />
                <SelectField
                  label="礼金"
                  value={custom.keyMonths}
                  options={DEPOSIT_MONTHS.map((m) => [m, monthsLabel(m)])}
                  onChange={(v) => setCustom({ keyMonths: v })}
                />
              </div>
            )}
          </section>
        </div>

        <div className="sim-main">
          {rows.length === 0 ? (
            <div className="empty">
              <h2>比べる部屋がまだありません</h2>
              <p>お気に入りか内見予定に部屋を入れると、ここで2年間の費用を比べられます。家賃を自分で入力して試すこともできます。</p>
              <div className="page-actions">
                <button type="button" className="btn primary small" onClick={onSearch}>
                  <Icon name="search" size={18} />
                  部屋をさがす
                </button>
                <button type="button" className="btn ghost small" onClick={() => setCustom({ ...CUSTOM_DEFAULTS, on: true })}>
                  <Icon name="plus" size={18} />
                  家賃を入力して試す
                </button>
              </div>
            </div>
          ) : (
            <>
              <ol className="sim-list">
                {rows.map((row) => {
                  const r = row.result;
                  const diff = r.total - min;
                  const id = row.id;
                  return (
                    <li className="sim-row" key={row.key}>
                      <div className="sim-row-head">
                        <div className="sim-room">
                          {id ? (
                            <button type="button" className="sim-name" onClick={() => onOpen(id)}>
                              {row.name}
                              <Icon name="right" size={14} />
                            </button>
                          ) : (
                            <span className="sim-name">{row.name}</span>
                          )}
                          <p className="sim-spec">{row.spec}</p>
                          {(row.visit || rows.length > 1) && (
                            <ul className="tags">
                              {rows.length > 1 && diff === 0 && <li className="two">いちばん安い</li>}
                              {diff > 0 && <li>いちばん安い部屋より +{manYen(diff)}</li>}
                              {row.visit && <li className="visit">内見予定</li>}
                            </ul>
                          )}
                        </div>
                        <p className="sim-total">
                          <small>2年間の合計</small>
                          <span>
                            約<b>{man(r.total)}</b>万円
                          </span>
                        </p>
                      </div>
                      <Bar result={r} max={max} />
                      <ul className="sim-legend">
                        {GROUPS.map((g) => (
                          <li key={g}>
                            <i className={g} />
                            {SIM_GROUP_LABEL[g]} <b>{r.groups[g] ? manYen(r.groups[g]) : 'なし'}</b>
                          </li>
                        ))}
                      </ul>
                      <p className="sim-per">
                        1ヶ月あたり <b>約{manYen(r.perMonth)}</b>
                        <span>（ひとり 約{manYen(r.perMonth / 2)}）</span>
                      </p>
                      <Breakdown result={r} />
                    </li>
                  );
                })}
              </ol>
              <p className="hint sim-note">
                一般的な条件での概算です。実際の費用は契約内容によって変わります。2年を超えて住むときは、更新料（賃料の1ヶ月分が一般的）が別にかかります。
                「1ヶ月あたり」は、2年間の合計を{SIM_MONTHS}で割った金額です。計算の前提は、この端末に保存されます。
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
