import { useEffect, useState } from 'react';
import type { SavedCond } from '../lib/board';
import { SAVED_NAME_MAX } from '../lib/saved';
import { describe, timeLabel } from './HistorySheet';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

interface Props {
  list: SavedCond[];
  /** ふたりで共有しているか（共有ボードを使っているか） */
  shared: boolean;
  reload: () => Promise<void>;
  /** いまの画面の条件（クエリ文字列） */
  current: string;
  canon: (query: string) => string;
  onAdd: (name: string) => void;
  onRemove: (entry: SavedCond) => void;
  onRestore: (entry: SavedCond) => void;
  onClose: () => void;
}

/** いまの条件から、保存するときの名前の候補を作る（例: 茅場町・江戸川区・2LDK） */
function suggestName(query: string): string {
  const labels = describe(query).filter((label) => label !== '二人入居不可を除く' && label !== '二人入居可');
  if (!labels.length) return '条件なし';
  const name = labels.slice(0, 3).join('・').replace(/Aさん |Bさん /g, '');
  return name.length > SAVED_NAME_MAX ? name.slice(0, SAVED_NAME_MAX) : name;
}

/** 名前を付けて保存した検索条件。いまの条件を保存したり、保存した条件に切り替えたりできる。 */
export function SavedSheet({ list, shared, reload, current, canon, onAdd, onRemove, onRestore, onClose }: Props) {
  const [name, setName] = useState(() => suggestName(current));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    reload().then(
      () => setFailed(false),
      () => setFailed(true),
    );
  }, [reload]);

  const same = list.find((e) => canon(e.q) === current);

  return (
    <Sheet title="保存した条件" onClose={onClose}>
      <p className="hint">
        名前を付けて保存した条件は、削除するまで残ります。
        {shared ? 'ふたりで共有していて、どちらの端末からも使えます。' : 'この端末に保存されます。'}
      </p>

      <form
        className="saved-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (same) return;
          onAdd(name);
          setName('');
        }}
      >
        <label htmlFor="saved-name">いまの条件に名前を付けて保存</label>
        <div className="saved-row">
          <input
            id="saved-name"
            type="text"
            value={name}
            maxLength={SAVED_NAME_MAX}
            placeholder="例：茅場町まで30分・2LDK"
            enterKeyHint="done"
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" className="btn primary small" disabled={Boolean(same)}>
            保存
          </button>
        </div>
        {same ? (
          <p className="saved-same">いまの条件は「{same.name}」として保存済みです。</p>
        ) : (
          <ul className="hist-labels">
            {describe(current).map((label) => (
              <li key={label}>{label}</li>
            ))}
          </ul>
        )}
      </form>

      {failed && <p className="saved-warn">最新の内容を読み込めませんでした。表示しているのは前に読み込んだ内容です。</p>}

      {list.length === 0 ? (
        <p className="hist-empty">まだ保存した条件はありません。</p>
      ) : (
        <ol className="hist saved-list">
          {list.map((e) => {
            const labels = describe(e.q);
            const isCurrent = canon(e.q) === current;
            return (
              <li key={e.id} className={isCurrent ? 'now' : ''}>
                <div className="saved-head">
                  <div>
                    <h3>{e.name}</h3>
                    <time dateTime={new Date(e.at).toISOString()}>{timeLabel(e.at)} に保存</time>
                  </div>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`「${e.name}」を削除`}
                    onClick={() => {
                      if (window.confirm(`「${e.name}」を削除しますか？${shared ? '相手の端末からも消えます。' : ''}`)) onRemove(e);
                    }}
                  >
                    <Icon name="close" size={18} />
                  </button>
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
                {isCurrent ? (
                  <p className="saved-now">
                    <span className="hist-now">いまの条件</span>
                  </p>
                ) : (
                  <button type="button" className="btn ghost small saved-use" onClick={() => onRestore(e)}>
                    この条件で探す
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </Sheet>
  );
}
