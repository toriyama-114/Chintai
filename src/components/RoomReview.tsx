import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { SOURCE_LABEL, type Property } from '../data/properties';
import type { Conditions } from '../lib/conditions';
import type { DetailState } from '../lib/detail';
import { money, reviewFavorite } from '../lib/favorite-review';
import { reviewCloud, type SavedReview, type SavedTopic } from '../lib/review-cloud';
import {
  cloudSaved, heldApiKey, holdApiKey, mergeStatus, newer, onHeldKeyChange, onReviewSaved, requestStatus,
  reviewDirectly, reviewInput, reviewUrl, type ReviewStatus,
} from '../lib/review-client';
import { evaluateTopics, REVIEW_GROUPS, REVIEW_TONES, reviewTone, type ReviewTone, type ReviewTopic } from '../lib/review-topics';
import { Icon } from './Icon';

type Topic = ReviewTopic | SavedTopic;

/** 見出しの行に出す点数。推定の点数は枠を破線にし、採点できなかった項目は「—」にする（言葉での説明は、開いた中に出す）。 */
function ScoreBadge({ score, estimated }: { score: number | null; estimated: boolean }) {
  const level = score === null ? 'none' : score >= 4 ? 'high' : score === 3 ? 'mid' : 'low';
  return <span className={`review-score ${level}${estimated ? ' estimated' : ''}`}>
    {score === null ? <><span aria-hidden="true">—</span><span className="sr-only">採点なし</span></>
      : <><b>{score}</b><small>/5</small>{estimated && <span className="sr-only">（推定）</span>}</>}
  </span>;
}

const markOf = (tone: ReviewTone) => REVIEW_TONES.find((t) => t.tone === tone)!.mark;

function TopicItem({ topic, open, onToggle, p, market, onOpen }: {
  topic: Topic;
  open: boolean;
  onToggle: () => void;
  p: Property;
  market: ReturnType<typeof reviewFavorite>;
  onOpen: (id: string) => void;
}) {
  const body = useId();
  const saved = 'aiComment' in topic;
  const tone = reviewTone(topic.finding);
  return <li className={`review-item tone-${tone}${open ? ' open' : ''}`}>
    <button type="button" className="review-item-head" aria-expanded={open} aria-controls={body} onClick={onToggle}>
      <span className={`review-mark tone-${tone}`} aria-hidden="true">{markOf(tone)}</span>
      <span className="review-item-title">{topic.title}<span className="sr-only">（{topic.finding}）</span></span>
      {saved && topic.score !== undefined && <ScoreBadge score={topic.score} estimated={Boolean(topic.estimated)} />}
      <Icon name="down" size={16} />
    </button>
    <div id={body} className="review-item-body" hidden={!open}>
      <p className="review-item-comment">{saved ? topic.aiComment : topic.comment}</p>
      {saved && topic.score === null && <p className="review-score-note">判断材料がなく、採点していません。</p>}
      {saved && topic.score != null && topic.estimated && <p className="review-score-note">点数は、構造や築年などの一般的な傾向から補った推定です。</p>}
      <h6>根拠<span className="review-finding">{topic.finding}</span></h6>
      <ul>{topic.evidence.map((line, i) => <li key={i}>{line}</li>)}</ul>
      {/* AIのコメントは確かめることまで書くので、定型の「確認したいこと」は自動チェックのときだけ出す。 */}
      {!saved && <div className="review-check">
        <h6><Icon name="check" size={14} /> 確認したいこと</h6>
        <p>{topic.check}</p>
      </div>}
      {topic.id === 'market' && <>
        <h6>比べ方</h6>
        <p>市区町村・最寄り駅・建物種別・間取り・バス利用が同じで、面積±10%、築年数±10年、駅まで±5分の募集。</p>
        {market.kind === 'compared' && <>
          <h6>いま募集中の近い条件の部屋</h6>
          {market.examples.map((q) => <button type="button" className="review-example" key={q.id} onClick={() => onOpen(q.id)}>
            <span>{q.name} {q.room}</span><b>{money(q.rent + q.fee)}</b><Icon name="right" size={14} />
          </button>)}
        </>}
      </>}
      {topic.id === 'disaster' && <a className="link-btn" href="https://disaportal.gsi.go.jp/" target="_blank" rel="noreferrer">ハザードマップで調べる ↗</a>}
      {topic.id === 'facilities' && <>
        {p.address && <a className="link-btn" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`スーパー ${p.address}`)}`} target="_blank" rel="noreferrer">Googleマップで周辺のスーパーを見る ↗</a>}
        <a className="link-btn" href="https://www.iryou.teikyouseido.mhlw.go.jp/" target="_blank" rel="noreferrer">医療情報ネットで診療日を調べる ↗</a>
      </>}
      {topic.id === 'lease' && p.url && <a className="link-btn" href={p.url} target="_blank" rel="noreferrer">{SOURCE_LABEL[p.source]}の募集条件を見る ↗</a>}
    </div>
  </li>;
}

interface RoomProps {
  p: Property;
  listings: Property[];
  state: DetailState;
  /** ふたりの条件（通勤時間と家賃の上限を、採点の材料として渡す） */
  c: Conditions;
  onOpen: (id: string) => void;
}

export function RoomReview({ p, listings, state, c, onOpen }: RoomProps) {
  const url = reviewUrl(p);
  const [status, setStatus] = useState<ReviewStatus | null>(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  // このブラウザから採点するとき（direct）に使うもの: 入力中のAPIキー、キーを覚えているか、採点や保存の失敗、保存できていない評価。
  const [keyText, setKeyText] = useState('');
  const [hasKey, setHasKey] = useState(() => heldApiKey() !== '');
  const [runError, setRunError] = useState('');
  const [unsaved, setUnsaved] = useState<SavedReview | null>(null);
  const keyId = useId();
  const sending = useRef(false);
  const startedFrom = useRef<string | null | undefined>(undefined);
  // null のあいだは既定の開き方に従う（一覧はAI評価があれば開く。各項目は「注意」だけ開く）。
  const [listOpen, setListOpen] = useState<boolean | null>(null);
  const [openIds, setOpenIds] = useState<Set<string> | null>(null);
  const [filter, setFilter] = useState<ReviewTone | null>(null);
  const heading = useId();
  const concernsHeading = useId();
  const panel = useId();
  const busy = status?.busy ?? false;
  const saved = status?.saved;
  const market = useMemo(() => reviewFavorite(p, listings), [p, listings, p.direction]);
  const detail = state.status === 'ready' ? state.detail : null;
  const topics = evaluateTopics(p, detail, market);

  // 読み込みと進行状況の確認はすべてGET。リロード後もサーバーで実行中の一括評価を引き継ぐ。
  // クラウドに保存された評価があれば、それも読む（鍵付きリンクを開いた端末だけ）。新しいほうを表示する。
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const stopped = () => controller.signal.aborted;
    // クラウドの評価は、開いたときに1回だけ読む。ok は、クラウドに読み書きできるか。
    let cloud: { ok: boolean; saved: SavedReview | null } | undefined;
    async function read() {
      try {
        const next = await requestStatus(url, { signal: controller.signal });
        // クラウドを読めないとき（保存先のルールが古い・圏外など）は、この端末で分かる範囲だけを出す。
        cloud ??= await cloudSaved(p);
        if (stopped()) return;
        const merged = mergeStatus(next, cloud);
        if (next.busy && startedFrom.current === undefined) startedFrom.current = merged.saved?.savedAt ?? null;
        setStatus(merged);
        setError('');
        if (next.busy) timer = setTimeout(read, 1000);
      } catch (err) {
        if (!stopped()) setError(err instanceof Error ? err.message : '評価を読み込めませんでした。');
      }
    }
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [url, refresh]);

  // 部屋の詳細を開いたまま、一括評価でこの部屋の評価が保存されたら読み直す。キーの入力・消去も、一括評価の画面と揃える。
  useEffect(() => {
    const ids = new Set([p.id, ...(p.aliases ?? [])]);
    const offSaved = onReviewSaved((id) => { if (ids.has(id)) setRefresh((n) => n + 1); });
    const offKey = onHeldKeyChange(() => setHasKey(heldApiKey() !== ''));
    return () => { offSaved(); offKey(); };
  }, [p]);

  /** 評価をクラウドに保存する。保存できなかった評価は覚えておき、あとで保存し直せるようにする。 */
  async function store(review: SavedReview) {
    try {
      const client = await reviewCloud();
      if (!client) throw new Error('no cloud');
      await client.putSaved(review);
      setUnsaved(null);
      setRunError('');
    } catch {
      setUnsaved(review);
      setRunError('評価はできましたが、保存できませんでした。このまま画面を閉じると、結果は残りません。');
    }
  }

  async function start() {
    if (sending.current || busy || !status?.enabled) return;
    const apiKey = status.direct ? keyText.trim() || heldApiKey() : '';
    if (status.direct && !apiKey) return;
    sending.current = true;
    startedFrom.current = saved?.savedAt ?? null;
    setSubmitting(true);
    setListOpen(true);
    setFilter(null);
    setRunError('');
    const input = reviewInput(p, detail, market, c);
    try {
      if (status.direct) {
        // このブラウザからOpenAIを呼ぶ（キーの送り先はOpenAIだけ）。キーが違うときは覚えているキーが消えるので、入力し直してもらう。
        const built = await reviewDirectly(p, input, apiKey);
        setKeyText('');
        setStatus((now) => now && { ...now, saved: built });
        await store(built);
        return;
      }
      const posted = await requestStatus(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ previous: status.localSavedAt ?? null, ...input }),
      });
      setStatus((now) => ({ ...now, ...posted, saved: newer(posted.saved, now?.saved ?? null) }));
      setError('');
      setRefresh((n) => n + 1);
    } catch (err) {
      const message = err instanceof Error ? err.message : '評価を開始できませんでした。';
      if (status.direct) setRunError(message);
      else setError(message);
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }

  function forgetKey() {
    holdApiKey('');
    setKeyText('');
  }

  const direct = Boolean(status?.direct);
  const working = busy || submitting;
  const problem = error || runError || status?.error;
  const canRun = Boolean(status?.enabled) && !error;
  const savedTime = saved && new Date(saved.savedAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const justSaved = saved && startedFrom.current !== undefined && saved.savedAt !== startedFrom.current;

  const shown: Topic[] = saved?.topics ?? topics;
  const unscored = Boolean(saved) && saved!.topics.every((t) => t.score === undefined);
  // 懸念点の確認を入れる前に保存した評価には、一覧そのものが無い（空の配列は「見つからなかった」）。
  const concerns = saved && Array.isArray(saved.concerns) ? saved.concerns : null;
  const counts = REVIEW_TONES.map((t) => ({ ...t, count: shown.filter((x) => reviewTone(x.finding) === t.tone).length }));
  // 絞り込み中の区分が0件になったら（詳細の読み込みで結果が変わったときなど）、絞り込みを外す。
  const active = counts.find((c) => c.tone === filter && c.count > 0) ?? null;
  const visible = active ? shown.filter((t) => reviewTone(t.finding) === active.tone) : shown;
  const panelOpen = listOpen ?? (Boolean(saved) || working);
  // 見出しだけの一覧にして、はじめは「注意」と点数の低い項目（2以下）だけ開いておく。
  const expanded = openIds ?? new Set(shown.filter((t) => reviewTone(t.finding) === 'warn'
    || ('aiComment' in t && typeof t.score === 'number' && t.score <= 2)).map((t) => t.id));
  // 以前の形式の評価にだけ出す案内。
  const lead = !status && !error ? '保存した評価を確認中…'
    : !saved ? '' : unscored ? '点数のない以前の形式です。再評価すると点数が付きます。'
    : !concerns ? '再評価すると、貸主・仲介会社が強調しない点もチェックします。' : '';
  const allOpen = visible.every((t) => expanded.has(t.id));
  const groups = REVIEW_GROUPS.map((group) => ({ group, items: visible.filter((t) => group.ids.includes(t.id)) })).filter((g) => g.items.length > 0);

  function toggle(ids: string[], open: boolean) {
    const next = new Set(expanded);
    for (const id of ids) open ? next.add(id) : next.delete(id);
    setOpenIds(next);
  }

  // このブラウザから採点するときだけ出す、APIキーの入力欄。キーを覚えているあいだは、入力済みであることだけを示す。
  const needKey = direct && !hasKey && !keyText.trim();
  const keyField = direct && <div className="review-key">
    {hasKey ? <p><Icon name="check" size={14} /> OpenAIのAPIキーは入力済みです。
      <button type="button" className="link-btn" onClick={forgetKey}>キーを消す</button></p>
      : <>
        <label htmlFor={keyId}>OpenAIのAPIキー</label>
        <input id={keyId} type="password" autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="sk-…"
          value={keyText} onChange={(e) => setKeyText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && state.status !== 'loading') void start(); }} />
      </>}
    <small>キーは保存しません。ページを閉じると消えます。</small>
  </div>;

  return <section className="room-review" aria-labelledby={heading}>
    <header className="review-head">
      <h4 id={heading}><Icon name="spark" size={18} /> AI評価</h4>
      {saved && <span className="review-badge"><Icon name="check" size={13} /> {savedTime} 評価</span>}
    </header>
    {lead && <p className="review-lead">{lead}</p>}

    {canRun && !saved && !working && <div className="review-cta">
      {keyField}
      <button type="button" className="btn primary" onClick={start} disabled={state.status === 'loading' || needKey}>
        <Icon name="spark" size={18} /> 10項目をAIで評価する
      </button>
      <small>{state.status === 'loading' ? '募集元の詳細を読み込み中…' : '掲載情報・通勤時間・家賃の上限をOpenAIに送ります（数十秒）'}</small>
    </div>}
    <div role="status" className={working ? 'review-status working' : 'review-status'}>
      {working ? <>
        <span className="review-progress" />
        <b>AIが評価しています…</b>
        <span>数十秒かかります。{direct ? 'この画面を開いたままにしてください。' : '画面を閉じても続きます。'}</span>
      </> : justSaved && !problem ? <><Icon name="check" size={16} /> 評価を保存しました</> : null}
    </div>
    {status && !status.enabled && <p className="review-note">AI評価を実行できるのは、鍵付きリンクを開いた端末と、APIキーを設定したPCのローカル版です。</p>}
    {problem && <div className="review-error" role="alert">
      <p>{problem} {saved && !unsaved && '前回の評価は保存されています。'}</p>
      {error ? <button type="button" className="link-btn" onClick={() => setRefresh((n) => n + 1)}>保存状況を再読み込み</button>
        : unsaved && <button type="button" className="link-btn" onClick={() => void store(unsaved)}>もう一度保存する</button>}
    </div>}

    {concerns && <section className="review-concerns" aria-labelledby={concernsHeading}>
      <h5 id={concernsHeading}><Icon name="search" size={16} /> 貸主・仲介会社が強調しない点<span className="review-concerns-count">{concerns.length > 0 ? `${concerns.length}件` : 'なし'}</span></h5>
      {/* 見出しと根拠までを見せ、押すと確かめ方が開く。 */}
      {concerns.length > 0 && <ul>{concerns.map((item, i) => <li key={i}><details>
        <summary>
          <span className="review-concern-title"><span className="review-concern-kind">{item.kind}</span>{item.title}</span>
          <Icon name="down" size={16} />
          <span className="review-concern-basis">{item.basis}</span>
        </summary>
        <p className="review-concern-ask"><b>確かめ方</b>{item.ask}</p>
      </details></li>)}</ul>}
    </section>}

    <div className="review-list-head">
      <button type="button" className="review-toggle" aria-expanded={panelOpen} aria-controls={panel} onClick={() => setListOpen(!panelOpen)}>
        <Icon name={panelOpen ? 'down' : 'right'} size={16} />
        {saved ? `${shown.length}項目の評価` : '自動チェック'}
      </button>
      <div className="review-summary" role="group" aria-label="結果の内訳（押すと絞り込み）">
        {counts.map((c) => <button type="button" key={c.tone} className={`review-count tone-${c.tone}`} disabled={!c.count}
          aria-pressed={active?.tone === c.tone} onClick={() => { setFilter(active?.tone === c.tone ? null : c.tone); setListOpen(true); }}>
          <span className={`review-mark tone-${c.tone}`} aria-hidden="true">{c.mark}</span>
          <span className="sr-only">{c.label}</span>
          <b>{c.count}</b>
        </button>)}
      </div>
    </div>
    <div id={panel} hidden={!panelOpen} className={`review-list${working ? ' working' : ''}${justSaved ? ' fresh' : ''}`}>
      {groups.map(({ group, items }, n) => {
        return <section key={group.title}>
          <h5 className="review-group">
            {active ? `${group.title}（${active.label}のみ）` : group.title}
            {n === 0 && <button type="button" className="link-btn" onClick={() => toggle(visible.map((t) => t.id), !allOpen)}>
              {allOpen ? 'すべて閉じる' : 'すべて開く'}
            </button>}
          </h5>
          <ul className="review-items">
            {items.map((t) => <TopicItem key={t.id} topic={t} open={expanded.has(t.id)} onToggle={() => toggle([t.id], !expanded.has(t.id))}
              p={p} market={market} onOpen={onOpen} />)}
          </ul>
        </section>;
      })}
      {active && <button type="button" className="link-btn review-unfilter" onClick={() => setFilter(null)}>
        ほかの{shown.length - visible.length}項目も表示
      </button>}
    </div>

    {saved && <footer className="review-foot">
      {saved.facts && <details className="review-facts">
        <summary>AIに渡した情報を見る{saved.model && `（${saved.model}）`}</summary>
        <ul>{saved.facts.map((line, i) => <li key={i}>{line}</li>)}</ul>
      </details>}
      {saved.map && <small>周辺施設は「{saved.map.place}」の中心から検索。地図データ © OpenStreetMap contributors／住所検索は国土地理院</small>}
      {canRun && !working && keyField}
      {canRun && <button type="button" className="btn ghost small" onClick={start} disabled={working || state.status === 'loading' || needKey}>
        <Icon name="refresh" size={16} /> {working ? '評価中…' : '再評価する'}
      </button>}
    </footer>}
  </section>;
}
