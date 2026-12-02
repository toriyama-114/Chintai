import { useEffect, useId, useState } from 'react';
import type { Property } from '../data/properties';
import type { Conditions } from '../lib/conditions';
import { clearBatch, inPool, startBatch, stopBatch, useReviewBatch, type ItemState } from '../lib/review-batch';
import { heldApiKey, holdApiKey, loadStatus, onHeldKeyChange } from '../lib/review-client';
import { Icon } from './Icon';

interface Props {
  /** お気に入りの部屋（いま表示している並び順） */
  rooms: Property[];
  listings: Property[];
  c: Conditions;
  onOpen: (id: string) => void;
}

interface Survey {
  enabled: boolean;
  direct: boolean;
  reviewed: Set<string>;
}

const STATE_LABEL: Record<ItemState, string> = {
  waiting: '順番待ち',
  running: '評価中…',
  done: '評価しました',
  failed: '評価できませんでした',
  skipped: '止めたため未評価',
};

/** お気に入りの部屋を、まとめてAI評価するパネル。 */
export function ReviewBatch({ rooms, listings, c, onOpen }: Props) {
  const batch = useReviewBatch();
  const [survey, setSurvey] = useState<Survey | null>(null);
  const [surveyError, setSurveyError] = useState('');
  const [again, setAgain] = useState(false);
  const [keyText, setKeyText] = useState('');
  const [hasKey, setHasKey] = useState(() => heldApiKey() !== '');
  const heading = useId();
  const keyId = useId();
  const roomKey = rooms.map((p) => p.id).join(',');

  useEffect(() => onHeldKeyChange(() => setHasKey(heldApiKey() !== '')), []);

  // どの部屋が評価済みかを調べる。一括評価のあいだは調べず、終わったら調べ直す。
  useEffect(() => {
    if (batch.running || !rooms.length) return;
    const controller = new AbortController();
    inPool(rooms, 4, (p) => loadStatus(p, controller.signal))
      .then((list) => {
        if (controller.signal.aborted) return;
        setSurvey({
          // 評価の頼み方（ローカル版か、このブラウザからか）は端末で決まるので、どの部屋でも同じ
          enabled: list[0].enabled,
          direct: Boolean(list[0].direct),
          reviewed: new Set(rooms.filter((_, i) => list[i].saved).map((p) => p.id)),
        });
        setSurveyError('');
      })
      .catch(() => {
        if (!controller.signal.aborted) setSurveyError('保存した評価を確認できませんでした。');
      });
    return () => controller.abort();
    // rooms は描画のたびに作り直されるので、部屋の並び（roomKey）が変わったときだけ調べ直す
  }, [roomKey, batch.running]);

  if (!rooms.length) return null;

  const reviewed = survey ? rooms.filter((p) => survey.reviewed.has(p.id)).length : 0;
  const targets = survey ? (again ? rooms : rooms.filter((p) => !survey.reviewed.has(p.id))) : [];
  const direct = Boolean(survey?.direct);
  const needKey = direct && !hasKey && !keyText.trim();
  const finished = batch.items.filter((i) => i.state !== 'waiting' && i.state !== 'running').length;
  const current = batch.items.find((i) => i.state === 'running');
  const failed = batch.items.filter((i) => i.state === 'failed').length;

  function start() {
    if (!survey?.enabled || !targets.length || needKey) return;
    if (direct && keyText.trim()) holdApiKey(keyText.trim());
    setKeyText('');
    void startBatch(targets, { listings, c, direct });
  }

  return <section className="batch-review" aria-labelledby={heading}>
    <h2 id={heading}><Icon name="spark" size={18} /> お気に入りをまとめてAI評価</h2>

    {batch.running ? <div role="status" className="batch-progress">
      <p><b>{Math.min(finished + 1, batch.items.length)} / {batch.items.length}件目</b>
        {current && <span>「{current.name}」を評価しています…</span>}</p>
      <span className="batch-bar"><i style={{ width: `${(finished / batch.items.length) * 100}%` }} /></span>
      <small>1件ずつ順番に評価します。{direct ? '終わるまで、このアプリを開いたままにしてください。' : '終わるまで、このアプリを開いたままにしてください（ほかの画面に移っても続きます）。'}</small>
      <button type="button" className="btn ghost small" onClick={stopBatch} disabled={batch.stopping}>
        {batch.stopping ? '評価中の1件が終わったら止めます…' : '止める'}
      </button>
    </div>
      : surveyError ? <p className="review-note">{surveyError}</p>
      : !survey ? <p className="review-note">評価済みかどうかを確認中…</p>
      : !survey.enabled ? <p className="review-note">まとめて評価するには、鍵付きリンクを開いた端末か、APIキーを設定したPCのローカル版で開いてください。</p>
      : <div className="batch-start">
        <p>{reviewed === rooms.length ? `${rooms.length}件すべて評価済みです。`
          : `${rooms.length}件のうち、${rooms.length - reviewed}件がまだAI評価されていません。`}</p>
        {reviewed > 0 && <label className="batch-again">
          <input type="checkbox" checked={again} onChange={(e) => setAgain(e.target.checked)} />
          評価済みの{reviewed}件も評価し直す
        </label>}
        {direct && <div className="review-key">
          {hasKey ? <p><Icon name="check" size={14} /> OpenAIのAPIキーは入力済みです。
            <button type="button" className="link-btn" onClick={() => holdApiKey('')}>キーを消す</button></p>
            : <>
              <label htmlFor={keyId}>OpenAIのAPIキー</label>
              <input id={keyId} type="password" autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="sk-…"
                value={keyText} onChange={(e) => setKeyText(e.target.value)} />
            </>}
          <small>キーはOpenAIへの送信にだけ使い、この端末にもサーバーにも保存しません。ページを閉じるか再読み込みすると消えます。</small>
        </div>}
        <button type="button" className="btn primary" onClick={start} disabled={!targets.length || needKey}>
          <Icon name="spark" size={18} /> {targets.length ? `${targets.length}件をAIで評価する` : '評価する部屋はありません'}
        </button>
        {targets.length > 0 && <small>1件ずつ順番に、掲載情報と通勤時間・家賃の上限をOpenAIに送ります（{targets.length}回の呼び出し）。1件あたり数十秒かかります。</small>}
      </div>}

    {batch.items.length > 0 && <div className="batch-result">
      {!batch.running && <p className="batch-summary">
        {batch.items.length - failed - batch.items.filter((i) => i.state === 'skipped').length}件を評価しました。
        {failed > 0 && `${failed}件は評価できませんでした。`}
        <button type="button" className="link-btn" onClick={clearBatch}>結果を閉じる</button>
      </p>}
      <ul>
        {batch.items.map((item) => <li key={item.id} className={`batch-item ${item.state}`}>
          <button type="button" onClick={() => onOpen(item.id)}>
            <span className="batch-name">{item.name}</span>
            <span className="batch-state">{item.state === 'done' && <Icon name="check" size={14} />}{STATE_LABEL[item.state]}</span>
            <Icon name="right" size={14} />
          </button>
          {item.error && <p className="batch-error">{item.error}</p>}
        </li>)}
      </ul>
    </div>}
  </section>;
}
