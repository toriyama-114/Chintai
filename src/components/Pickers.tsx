import { useMemo, useState } from 'react';
import { PROPERTIES } from '../data/properties';
import { ALL_STATIONS, LINES, POPULAR_STATIONS, STATION_LINES, WARDS, WARD_GROUPS } from '../data/stations';
import { WHO_LABEL, type Conditions, type Who } from '../lib/conditions';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

function toggled<T>(list: T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

const WARD_COUNT = new Map<string, number>();
for (const p of PROPERTIES) WARD_COUNT.set(p.ward, (WARD_COUNT.get(p.ward) ?? 0) + 1);

interface BrowserProps {
  selected: string[];
  multi: boolean;
  onToggle: (station: string) => void;
  /** 複数選択のとき、路線の全駅をまとめて選択・解除する */
  onSetMany?: (stations: string[], on: boolean) => void;
}

/** 駅名検索 ＋ 路線ごとの駅一覧 */
function StationBrowser({ selected, multi, onToggle, onSetMany }: BrowserProps) {
  const [query, setQuery] = useState('');
  const [openLine, setOpenLine] = useState<string | null>(null);
  const q = query.trim().replace(/駅$/, '');
  const found = useMemo(() => (q ? ALL_STATIONS.filter((s) => s.includes(q)).slice(0, 40) : []), [q]);

  const stationButton = (s: string) => {
    const on = selected.includes(s);
    return (
      <button key={s} type="button" className={on ? 'chip on' : 'chip'} aria-pressed={on} onClick={() => onToggle(s)}>
        {on && <Icon name="check" size={15} />}
        {s}
      </button>
    );
  };

  return (
    <div className="browser">
      <label className="search-box">
        <Icon name="search" size={18} />
        <input
          type="search"
          inputMode="search"
          placeholder="駅名で検索（例：渋谷）"
          aria-label="駅名で検索"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>

      {q ? (
        found.length ? (
          <ul className="result-list">
            {found.map((s) => {
              const on = selected.includes(s);
              return (
                <li key={s}>
                  <button type="button" className={on ? 'result-row on' : 'result-row'} aria-pressed={on} onClick={() => onToggle(s)}>
                    <span className="result-name">{s}駅</span>
                    <span className="result-lines">{(STATION_LINES.get(s) ?? []).map((l) => l.short).join('・')}</span>
                    {on && <Icon name="check" size={18} />}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="hint center">「{q}」に一致する駅が見つかりません。</p>
        )
      ) : (
        <>
          {!multi && (
            <>
              <h4>よく選ばれる駅</h4>
              <div className="chips">{POPULAR_STATIONS.map(stationButton)}</div>
            </>
          )}
          <h4>沿線から選ぶ</h4>
          <ul className="line-list">
            {LINES.map((l) => {
              const stations = [...new Set(l.stations)];
              const picked = stations.filter((s) => selected.includes(s)).length;
              const open = openLine === l.id;
              return (
                <li key={l.id}>
                  <button type="button" className="line-row" aria-expanded={open} onClick={() => setOpenLine(open ? null : l.id)}>
                    <i className="line-dot" style={{ background: l.color }} />
                    <span className="line-name">{l.name}</span>
                    {picked > 0 && <span className="count-badge">{picked}</span>}
                    <Icon name={open ? 'down' : 'right'} size={16} />
                  </button>
                  {open && (
                    <div className="line-body">
                      {multi && onSetMany && (
                        <button type="button" className="link-btn" onClick={() => onSetMany(stations, picked !== stations.length)}>
                          {picked === stations.length ? 'この沿線の選択を解除' : 'この沿線の駅をすべて選択'}
                        </button>
                      )}
                      <div className="chips">{stations.map(stationButton)}</div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

/** 通勤先の駅を 1 つ選ぶ */
export function CommutePicker(props: { who: Who; current: string | null; onPick: (station: string) => void; onClose: () => void }) {
  return (
    <Sheet title={`${WHO_LABEL[props.who]}の通勤先`} onClose={props.onClose}>
      <p className="hint">職場や学校の最寄り駅を選んでください。</p>
      <StationBrowser selected={props.current ? [props.current] : []} multi={false} onToggle={props.onPick} />
    </Sheet>
  );
}

/** 住みたいエリア・沿線・駅を複数選ぶ */
export function LocationPicker(props: {
  c: Conditions;
  tab: 'area' | 'line';
  count: number;
  onChange: (next: Conditions) => void;
  onClose: () => void;
}) {
  const { c, onChange } = props;
  const [tab, setTab] = useState(props.tab);
  const total = c.areas.length + c.stations.length;

  return (
    <Sheet
      title="エリア・沿線"
      onClose={props.onClose}
      action={
        total > 0 && (
          <button type="button" className="link-btn" onClick={() => onChange({ ...c, areas: [], stations: [] })}>
            クリア
          </button>
        )
      }
      footer={
        <button type="button" className="btn primary" onClick={props.onClose}>
          決定する（{props.count.toLocaleString('ja-JP')}件）
        </button>
      }
    >
      <div className="seg" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'area'} className={tab === 'area' ? 'on' : ''} onClick={() => setTab('area')}>
          エリア{c.areas.length > 0 && `（${c.areas.length}）`}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'line'} className={tab === 'line' ? 'on' : ''} onClick={() => setTab('line')}>
          沿線・駅{c.stations.length > 0 && `（${c.stations.length}）`}
        </button>
      </div>

      {tab === 'area' ? (
        WARD_GROUPS.map((group) => (
          <div key={group}>
            <h4>{group}</h4>
            <div className="ward-grid">
              {WARDS.filter((w) => w.group === group).map((w) => (
                <label key={w.name} className={c.areas.includes(w.name) ? 'ward on' : 'ward'}>
                  <input type="checkbox" checked={c.areas.includes(w.name)} onChange={() => onChange({ ...c, areas: toggled(c.areas, w.name) })} />
                  <span>{w.name}</span>
                  <small>{WARD_COUNT.get(w.name) ?? 0}</small>
                </label>
              ))}
            </div>
          </div>
        ))
      ) : (
        <StationBrowser
          selected={c.stations}
          multi
          onToggle={(s) => onChange({ ...c, stations: toggled(c.stations, s) })}
          onSetMany={(stations, on) =>
            onChange({
              ...c,
              stations: on ? [...new Set([...c.stations, ...stations])] : c.stations.filter((s) => !stations.includes(s)),
            })
          }
        />
      )}
    </Sheet>
  );
}
