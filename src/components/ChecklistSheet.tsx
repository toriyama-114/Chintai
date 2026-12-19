// 内見チェック: 内見した部屋ごとのチェックリスト（紙の「賃貸物件 内見チェックリスト」と同じ並び）。
// 項目と保存のしかたは lib/checks.ts。入力はその場で保存される。
import { useEffect, useState } from 'react';
import type { Property } from '../data/properties';
import {
  CHECK_SECTIONS,
  CHECK_TOTAL,
  MEASURE_DIMS,
  MEASURE_MAX,
  MEASURE_PLACES,
  MEMO_FIELDS,
  MEMO_MAX,
  VERDICTS,
  VERDICT_LABEL,
  checkedCount,
  hasContent,
  isChecked,
  measureField,
  measureOf,
  textOf,
  type CheckDoc,
  type CheckSection,
  type CheckValue,
} from '../lib/checks';
import { accessLabel, initialCost, man, yen } from '../lib/conditions';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

/** 「2026-12-20」→「12/20」 */
function shortDate(date: string): string {
  const [, m, d] = date.split('-');
  return `${Number(m)}/${Number(d)}`;
}

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** カードや部屋の詳細に出す、内見チェックの進み具合と、開くボタン */
export function CheckSummary({ doc, onOpen }: { doc: CheckDoc | undefined; onOpen: () => void }) {
  const started = hasContent(doc);
  const verdict = textOf(doc, 'verdict');
  const date = textOf(doc, 'date');
  return (
    <div className="check-strip">
      <p className="check-strip-info">
        <Icon name="list-check" size={16} />
        <b>内見チェック</b>
        {started ? (
          <span>
            {checkedCount(doc)}/{CHECK_TOTAL}
          </span>
        ) : (
          <span>まだ入力していません</span>
        )}
        {date && <span>{shortDate(date)} 訪問</span>}
        {verdict && <span className={`verdict ${verdict}`}>{VERDICT_LABEL.get(verdict)}</span>}
      </p>
      <button type="button" className="btn ghost small" onClick={onOpen}>
        {started ? '開く' : 'チェックする'}
      </button>
    </div>
  );
}

/** 採寸の入力欄（cm）。空にすると「未入力」に戻る */
function MeasureInput({ label, value, onChange }: { label: string; value: number | null; onChange: (v: number | null) => void }) {
  const parse = (text: string) => {
    const n = Number(text);
    return text.trim() !== '' && Number.isFinite(n) && n > 0 ? Math.min(MEASURE_MAX, Math.round(n * 10) / 10) : null;
  };
  const [text, setText] = useState(value === null ? '' : String(value));

  // ほかの端末で入力された値が届いたら、入力欄も合わせる（入力の途中の文字は書き換えない）
  useEffect(() => {
    setText((cur) => (parse(cur) === value ? cur : value === null ? '' : String(value)));
  }, [value]);

  return (
    <input
      type="number"
      inputMode="decimal"
      min={0}
      step={0.1}
      aria-label={label}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parse(e.target.value));
      }}
    />
  );
}

function SectionHead({ no, title, count }: { no: string; title: string; count?: string }) {
  return (
    <h3 className="chk-sec">
      <span>{no}</span>
      {title}
      {count && <small>{count}</small>}
    </h3>
  );
}

function Items({ section, doc, onSet }: { section: CheckSection; doc: CheckDoc | undefined; onSet: (field: string, value: CheckValue) => void }) {
  const done = section.items.filter(([id]) => isChecked(doc, id)).length;
  return (
    <section>
      <SectionHead no={section.no} title={section.title} count={`${done}/${section.items.length}`} />
      <ul className="chk-items">
        {section.items.map(([id, label]) => (
          <li key={id}>
            <label className={isChecked(doc, id) ? 'chk-item on' : 'chk-item'}>
              <input type="checkbox" checked={isChecked(doc, id)} onChange={(e) => onSet(id, e.target.checked)} />
              <span>{label}</span>
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface Props {
  /** 物件データにある部屋。募集が終わって物件データに無い部屋は null（保存してある物件名とチェックだけを出す） */
  p: Property | null;
  name: string;
  doc: CheckDoc | undefined;
  /** 共有ボードで、ふたりの端末に共有されるか */
  shared: boolean;
  onSet: (field: string, value: CheckValue) => void;
  onRemove: () => void;
  onClose: () => void;
}

export function ChecklistSheet({ p, name, doc, shared, onSet, onRemove, onClose }: Props) {
  const done = checkedCount(doc);
  const verdict = textOf(doc, 'verdict');
  const date = textOf(doc, 'date');
  const [room, building, apply] = CHECK_SECTIONS;

  return (
    <Sheet
      title="内見チェック"
      onClose={onClose}
      footer={
        <button type="button" className="btn primary" onClick={onClose}>
          閉じる（{done}/{CHECK_TOTAL} 確認済み）
        </button>
      }
    >
      <div className="chk">
        <div className="box chk-room">
          <h3>{name || '名前のない部屋'}</h3>
          {p ? (
            <>
              <p className="chk-access">
                {p.access[0].station}駅から{accessLabel(p.access[0])}・{p.layoutLabel}・{p.area}㎡
              </p>
              <dl className="chk-money">
                <div>
                  <dt>家賃</dt>
                  <dd>{p.rent.toLocaleString('ja-JP')}円</dd>
                </div>
                <div>
                  <dt>管理費・共益費</dt>
                  <dd>{yen(p.fee)}</dd>
                </div>
                <div>
                  <dt>月額合計</dt>
                  <dd>{(p.rent + p.fee).toLocaleString('ja-JP')}円</dd>
                </div>
                <div>
                  <dt>初期費用（目安）</dt>
                  <dd>約{man(initialCost(p).total)}万円</dd>
                </div>
              </dl>
            </>
          ) : (
            <p className="hint">この部屋は、いまの物件データにありません（募集が終わったか、取得範囲から外れました）。保存したチェックだけを表示しています。</p>
          )}
        </div>

        <div className="chk-date">
          <label>
            <span>訪問日</span>
            <input type="date" value={date} onChange={(e) => onSet('date', e.target.value)} />
          </label>
          {date !== today() && (
            <button type="button" className="link-btn" onClick={() => onSet('date', today())}>
              今日にする
            </button>
          )}
        </div>

        <Items section={room} doc={doc} onSet={onSet} />
        <Items section={building} doc={doc} onSet={onSet} />

        <section>
          <SectionHead no="03" title="採寸メモ（cm）" />
          <table className="chk-measure">
            <thead>
              <tr>
                <td />
                {MEASURE_DIMS.map(([dim, label]) => (
                  <th key={dim} scope="col">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {MEASURE_PLACES.map(([place, placeLabel]) => (
                <tr key={place}>
                  <th scope="row">{placeLabel}</th>
                  {MEASURE_DIMS.map(([dim, dimLabel]) => {
                    const field = measureField(place, dim);
                    return (
                      <td key={dim}>
                        <MeasureInput label={`${placeLabel}の${dimLabel}（cm）`} value={measureOf(doc, field)} onChange={(v) => onSet(field, v)} />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <Items section={apply} doc={doc} onSet={onSet} />

        <section>
          <SectionHead no="05" title="内見メモ" />
          <div className="seg chk-verdict" role="group" aria-label="内見したあとの判定">
            {VERDICTS.map(([id, label]) => (
              <button
                type="button"
                key={id}
                className={verdict === id ? `on ${id}` : ''}
                aria-pressed={verdict === id}
                onClick={() => onSet('verdict', verdict === id ? '' : id)}
              >
                {label}
              </button>
            ))}
          </div>
          {MEMO_FIELDS.map(([field, label]) => (
            <label className="chk-memo" key={field}>
              <span>{label}</span>
              <textarea rows={2} maxLength={MEMO_MAX} value={textOf(doc, field)} onChange={(e) => onSet(field, e.target.value)} />
            </label>
          ))}
        </section>

        <p className="hint">
          入力した内容は、その場で保存されます。
          {shared ? 'ふたりの端末で共有され、相手が付けたチェックも少し待つと反映されます。' : 'この端末に保存されます（ふたりの端末では共有されません）。'}
        </p>
        {doc && (
          <button
            type="button"
            className="link-btn chk-remove"
            onClick={() => {
              if (window.confirm(shared ? 'この部屋の内見チェックを消しますか？ふたりの端末から消えます。' : 'この部屋の内見チェックを消しますか？')) onRemove();
            }}
          >
            この部屋のチェックを消す
          </button>
        )}
      </div>
    </Sheet>
  );
}
