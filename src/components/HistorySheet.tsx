import { useEffect, useState } from 'react';
import type { HistEntry } from '../lib/board';
import { chips, fromParams, sortOptions } from '../lib/conditions';
import { Sheet } from './Sheet';

interface Props {
  /** 履歴を読み込む（新しい順） */
  load: () => Promise<HistEntry[]>;
  /** いまの画面の条件（クエリ文字列） */
  current: string;
  canon: (query: string) => string;
  onRestore: (query: string) => void;
  onClose: () => void;
}

export function timeLabel(at: number): string {
  if (!at) return '日時不明';
  const d = new Date(at);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 条件を、チップと同じ言葉で並べる */
export function describe(query: string): string[] {
  const c = fromParams(new URLSearchParams(query));
  const labels = chips(c).map((chip) => chip.label);
  if (c.sort !== 'rec') {
    const sort = sortOptions(c).find((o) => o.id === c.sort);
    if (sort) labels.push(sort.label);
  }
  return labels;
}

/** 共有ボードに残っている検索条件の履歴。選ぶと、その条件に戻せる。 */
export function HistorySheet({ load, current, canon, onRestore, onClose }: Props) {
  const [entries, setEntries] = useState<HistEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stopped = false;
    setFailed(false);
    load().then(
      (list) => {
        if (!stopped) setEntries(list);
      },
      () => {
        if (!stopped) setFailed(true);
      },
    );
    return () => {
      stopped = true;
    };
  }, [load, attempt]);

  return (
    <Sheet title="条件の履歴" onClose={onClose}>
      <p className="hint">ふたりで共有している条件の変更を、新しい順に30件まで残しています。選ぶとその条件に戻せます。</p>
      {failed ? (
        <div className="hist-empty">
          <p>履歴を読み込めませんでした。通信状況を確認してください。</p>
          <button type="button" className="btn ghost small" onClick={() => setAttempt(attempt + 1)}>
            もう一度読み込む
          </button>
        </div>
      ) : entries === null ? (
        <p className="hist-empty">読み込んでいます…</p>
      ) : entries.length === 0 ? (
        <p className="hist-empty">まだ履歴はありません。条件を変えると、ここに残ります。</p>
      ) : (
        <ol className="hist">
          {entries.map((e) => {
            const labels = describe(e.q);
            const isCurrent = canon(e.q) === current;
            return (
              <li key={e.id} className={isCurrent ? 'now' : ''}>
                <div className="hist-head">
                  <time dateTime={e.at ? new Date(e.at).toISOString() : undefined}>{timeLabel(e.at)}</time>
                  {isCurrent ? (
                    <span className="hist-now">いまの条件</span>
                  ) : (
                    <button type="button" className="btn ghost small" onClick={() => onRestore(e.q)}>
                      この条件に戻す
                    </button>
                  )}
                </div>
                {labels.length > 0 ? (
                  <ul className="hist-labels">
                    {labels.map((label) => (
                      <li key={label}>{label}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="hist-none">絞り込みなし</p>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </Sheet>
  );
}
