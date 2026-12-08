import { useMemo, useState } from 'react';
import { CRIME_YEAR, WARD_CRIME, WARD_MAP_SIZE, WARD_SHAPES } from '../data/ward-map';
import { POPULATION_DATE, WARD_POPULATION } from '../data/ward-population';
import { chips, search, type Conditions } from '../lib/conditions';
import { Icon } from './Icon';

type Layer = 'crime' | 'rent';

interface Props {
  c: Conditions;
  /** その区に絞って部屋をさがす */
  onSearchWard: (ward: string) => void;
}

interface RentStat {
  count: number;
  avg: number;
  min: number;
  max: number;
}

/** 値の小さい順 → 大きい順の 5 段階の色（1 つの色相で、薄い → 濃い） */
const RAMPS: Record<Layer, string[]> = {
  crime: ['#fbe3d6', '#f6bc9c', '#ee8d5c', '#d95926', '#a03d14'],
  rent: ['#cde2fb', '#86b6ef', '#3987e5', '#1c5cab', '#0d366b'],
};
const NO_DATA = '#eceae6';
const CLASSES = 5;

const CRIME_ROWS: [key: 'felony' | 'violent' | 'burglary' | 'theft' | 'other', label: string][] = [
  ['felony', '凶悪犯（強盗など）'],
  ['violent', '粗暴犯（暴行・傷害など）'],
  ['burglary', '侵入窃盗（空き巣など）'],
  ['theft', '非侵入窃盗（自転車盗・万引きなど）'],
  ['other', 'その他（詐欺など）'],
];

const man = (yen: number) => `${(yen / 10000).toFixed(1)}万円`;
const num = (n: number) => n.toLocaleString('ja-JP');
/** 危険度の単位: 人口これだけあたりの件数 */
const PER = 1000;
/** 危険度（人口 1,000 人あたりの件数）の表記 */
const rate = (v: number) => `${v.toFixed(1)}件`;
/** 区の件数を人口 1,000 人あたりにする（人口が分からなければ undefined） */
function perCapita(ward: string, count: number | undefined): number | undefined {
  const pop = WARD_POPULATION[ward];
  return count === undefined || !pop ? undefined : (count / pop) * PER;
}

/** 塗りの上に置く文字の色（塗りが暗ければ白、明るければ黒に近い色） */
function inkOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? '#26231f' : '#ffffff';
}

/**
 * 値のある区を、件数がほぼ同じになるように 5 段階に分ける。
 * → 区名 → 段階（0〜4）と、各段階の値の範囲
 */
function classify(values: Map<string, number>) {
  const sorted = [...values].sort((a, b) => a[1] - b[1]);
  const level = new Map<string, number>();
  const ranges: ([number, number] | null)[] = Array.from({ length: CLASSES }, () => null);
  sorted.forEach(([name, value], i) => {
    // 同じ値は同じ段階にする
    const k = i > 0 && sorted[i - 1][1] === value ? level.get(sorted[i - 1][0])! : Math.min(CLASSES - 1, Math.floor((i * CLASSES) / sorted.length));
    level.set(name, k);
    const r = ranges[k];
    ranges[k] = r ? [r[0], value] : [value, value];
  });
  return { level, ranges };
}

/** 東京 23 区のマップ。区ごとの危険度（人口あたりの犯罪件数）と平均家賃を、色の濃さで見比べる。 */
export function WardMap({ c, onSearchWard }: Props) {
  const [layer, setLayer] = useState<Layer>('crime');
  const [picked, setPicked] = useState<string | null>(null);

  // 平均家賃は、いまの絞り込み条件に合う部屋から計算する（区を見比べるためのものなので、エリア・駅の指定は外す）
  const base = useMemo<Conditions>(() => ({ ...c, areas: [], stations: [] }), [c]);
  const rent = useMemo(() => {
    const acc = new Map<string, { count: number; sum: number; min: number; max: number }>();
    for (const { p } of search(base)) {
      const a = acc.get(p.ward);
      if (a) {
        a.count++;
        a.sum += p.rent;
        a.min = Math.min(a.min, p.rent);
        a.max = Math.max(a.max, p.rent);
      } else acc.set(p.ward, { count: 1, sum: p.rent, min: p.rent, max: p.rent });
    }
    const out = new Map<string, RentStat>();
    for (const [ward, a] of acc) out.set(ward, { count: a.count, avg: a.sum / a.count, min: a.min, max: a.max });
    return out;
  }, [base]);
  const rentTotal = useMemo(() => [...rent.values()].reduce((n, r) => n + r.count, 0), [rent]);
  const condLabels = useMemo(() => chips(base).map((chip) => chip.label), [base]);

  const values = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of WARD_SHAPES) {
      const v = layer === 'crime' ? perCapita(s.name, WARD_CRIME[s.name]?.total) : rent.get(s.name)?.avg;
      if (v !== undefined) m.set(s.name, v);
    }
    return m;
  }, [layer, rent]);
  const { level, ranges } = useMemo(() => classify(values), [values]);
  /** 値の大きい順 */
  const ranking = useMemo(() => [...values].sort((a, b) => b[1] - a[1]), [values]);
  const top = ranking[0]?.[1] ?? 0;

  const ramp = RAMPS[layer];
  const fmt = layer === 'crime' ? rate : man;
  const fillOf = (name: string) => (level.has(name) ? ramp[level.get(name)!] : NO_DATA);
  const rankOf = (name: string) => ranking.findIndex(([n]) => n === name) + 1;

  const pickedShape = WARD_SHAPES.find((s) => s.name === picked);
  const crime = picked ? WARD_CRIME[picked] : undefined;
  const pop = picked ? WARD_POPULATION[picked] : undefined;
  const risk = picked ? perCapita(picked, crime?.total) : undefined;
  const pickedRent = picked ? rent.get(picked) : undefined;

  return (
    <div className="wardmap">
      <div className="page-head">
        <h1>区ごとのマップ</h1>
        <p>東京23区を色の濃さで見比べられます。区を選ぶと、くわしい数字が出ます。</p>
      </div>

      <div className="seg" role="tablist" aria-label="表示する内容">
        <button type="button" role="tab" aria-selected={layer === 'crime'} className={layer === 'crime' ? 'on' : ''} onClick={() => setLayer('crime')}>
          危険度
        </button>
        <button type="button" role="tab" aria-selected={layer === 'rent'} className={layer === 'rent' ? 'on' : ''} onClick={() => setLayer('rent')}>
          平均家賃
        </button>
      </div>

      <div className="wardmap-body">
        <div className="wardmap-main">
          <p className="wardmap-sub">
            {layer === 'crime'
              ? `${CRIME_YEAR}の1年間に警察が把握した犯罪（刑法犯）の件数を、区の人口で割った危険度です（人口1,000人あたりの件数）。`
              : `いまの条件に合う${num(rentTotal)}件の、賃料の平均です（管理費は含みません）。`}
          </p>

          <svg className="wardmap-svg" viewBox={`0 0 ${WARD_MAP_SIZE.width} ${WARD_MAP_SIZE.height}`} role="group" aria-label={`東京23区の${layer === 'crime' ? '危険度' : '平均家賃'}`}>
            {WARD_SHAPES.map((s) => {
              const v = values.get(s.name);
              return (
                <path
                  key={s.name}
                  d={s.d}
                  fill={fillOf(s.name)}
                  className="wardmap-area"
                  role="button"
                  tabIndex={0}
                  aria-pressed={picked === s.name}
                  aria-label={`${s.name} ${v === undefined ? 'データなし' : fmt(v)}`}
                  onClick={() => setPicked(s.name)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setPicked(s.name);
                    }
                  }}
                >
                  <title>{`${s.name} ${v === undefined ? 'データなし' : fmt(v)}`}</title>
                </path>
              );
            })}
            {/* 選んだ区は、ほかの区の境界線に隠れないように最後に縁を描く */}
            {pickedShape && <path d={pickedShape.d} className="wardmap-picked" />}
            {WARD_SHAPES.map((s) => (
              <text key={s.name} x={s.x} y={s.y} className="wardmap-label" fill={inkOn(fillOf(s.name))}>
                {s.name.replace(/区$/, '')}
              </text>
            ))}
          </svg>

          <div className="wardmap-legend">
            <p>{layer === 'crime' ? '色が濃いほど、人口あたりの件数が多い区です（人口1,000人あたりの件数）' : '色が濃いほど、平均家賃が高い区です（万円）'}</p>
            <ol>
              {ranges.map((r, i) => (
                <li key={i}>
                  <i style={{ background: ramp[i] }} />
                  <small>{r ? (layer === 'crime' ? `${r[0].toFixed(1)}〜` : `${(r[0] / 10000).toFixed(1)}〜`) : ''}</small>
                </li>
              ))}
            </ol>
          </div>
          {values.size < WARD_SHAPES.length && (
            <p className="wardmap-nodata">
              <i style={{ background: NO_DATA }} />
              {layer === 'rent' ? '条件に合う部屋が無い区' : 'データなし'}
            </p>
          )}

          <section className="wardmap-detail" aria-live="polite">
            {picked ? (
              <>
                <h2>{picked}</h2>
                <dl className="wardmap-figures">
                  <div className={layer === 'crime' ? 'on' : ''}>
                    <dt>危険度（1,000人あたり）</dt>
                    <dd>{risk !== undefined ? rate(risk) : 'データなし'}</dd>
                  </div>
                  <div className={layer === 'rent' ? 'on' : ''}>
                    <dt>平均家賃</dt>
                    <dd>{pickedRent ? man(pickedRent.avg) : '該当なし'}</dd>
                  </div>
                </dl>
                {values.has(picked) && (
                  <p className="wardmap-rank">
                    23区のうち、{layer === 'crime' ? '危険度の高い' : '高い'}ほうから{rankOf(picked)}番目
                  </p>
                )}
                {layer === 'crime' && crime && (
                  <table className="wardmap-table">
                    <thead>
                      <tr>
                        <th scope="col">罪種</th>
                        <th scope="col">件数</th>
                        <th scope="col">1,000人あたり</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <th scope="row">犯罪件数（合計）</th>
                        <td>{num(crime.total)}件</td>
                        <td>{risk !== undefined ? rate(risk) : '—'}</td>
                      </tr>
                      {CRIME_ROWS.map(([key, label]) => {
                        const r = perCapita(picked, crime[key]);
                        return (
                          <tr key={key}>
                            <th scope="row">{label}</th>
                            <td>{num(crime[key])}件</td>
                            <td>{r !== undefined ? `${r.toFixed(2)}件` : '—'}</td>
                          </tr>
                        );
                      })}
                      <tr>
                        <th scope="row">区の人口</th>
                        <td>{pop ? `${num(pop)}人` : 'データなし'}</td>
                        <td />
                      </tr>
                    </tbody>
                  </table>
                )}
                {layer === 'rent' && pickedRent && (
                  <table className="wardmap-table">
                    <tbody>
                      <tr>
                        <th scope="row">条件に合う部屋</th>
                        <td>{num(pickedRent.count)}件</td>
                      </tr>
                      <tr>
                        <th scope="row">いちばん安い部屋</th>
                        <td>{man(pickedRent.min)}</td>
                      </tr>
                      <tr>
                        <th scope="row">いちばん高い部屋</th>
                        <td>{man(pickedRent.max)}</td>
                      </tr>
                    </tbody>
                  </table>
                )}
                <button type="button" className="btn primary small" disabled={!pickedRent} onClick={() => onSearchWard(picked)}>
                  <Icon name="search" size={18} />
                  {pickedRent ? `${picked}の部屋を見る（${num(pickedRent.count)}件）` : '条件に合う部屋はありません'}
                </button>
              </>
            ) : (
              <p className="wardmap-empty">マップか下の一覧から区を選ぶと、くわしい数字と、その区の部屋を見られます。</p>
            )}
          </section>
        </div>

        <section className="wardmap-list">
          <h2>{layer === 'crime' ? '危険度の高い順（1,000人あたり）' : '平均家賃の高い順'}</h2>
          <ol>
            {ranking.map(([name, v], i) => (
              <li key={name}>
                <button type="button" className={picked === name ? 'on' : ''} aria-pressed={picked === name} onClick={() => setPicked(name)}>
                  <span className="wardmap-no">{i + 1}</span>
                  <span className="wardmap-name">{name}</span>
                  <span className="wardmap-bar" aria-hidden="true">
                    <i style={{ width: `${Math.max(2, (v / top) * 100)}%`, background: ramp[level.get(name)!] }} />
                  </span>
                  <span className="wardmap-value">{fmt(v)}</span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <p className="wardmap-note">
        {layer === 'crime' ? (
          <>
            出典: 警視庁「区市町村の町丁別、罪種別及び手口別認知件数」{CRIME_YEAR}、東京都「住民基本台帳による東京都の世帯と人口」{POPULATION_DATE}現在。危険度は、件数を区に住んでいる人の数で割ったものです。千代田区・中央区・港区・渋谷区・新宿区のように、住む人に比べて通勤・買い物で来る人がずっと多い区は、住んでいる人にとっての危険より高めに出ます。
          </>
        ) : (
          <>
            このサイトに取り込んだ物件のうち、いまの絞り込み条件（{condLabels.length ? condLabels.join('・') : '条件なし'}）に合う部屋の平均です。区どうしを見比べるため、エリア・駅の指定は外して計算しています。
          </>
        )}
      </p>
    </div>
  );
}
