import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { SOURCE_LABEL, type Property } from '../data/properties';
import type { Conditions } from '../lib/conditions';
import type { DetailState } from '../lib/detail';
import { money, reviewFavorite } from '../lib/favorite-review';
import { evaluateTopics, REVIEW_GROUPS, REVIEW_TONES, reviewFacts, reviewTone, type ReviewTone, type ReviewTopic } from '../lib/review-topics';
import { Icon } from './Icon';

// score が無いのは、採点を入れる前に保存した評価。null は、AIが「判断材料がない」とした項目。
type SavedTopic = ReviewTopic & { aiComment: string; score?: number | null; estimated?: boolean };
type Topic = ReviewTopic | SavedTopic;
interface ReviewStatus {
  enabled: boolean;
  busy: boolean;
  error: string | null;
  /** map は、周辺施設を地図データで調べられたときだけ入る（place は検索の中心にした町丁目） */
  saved: { roomId: string; savedAt: string; model?: string; facts?: string[]; map?: { place: string }; topics: SavedTopic[] } | null;
}

async function requestStatus(url: string, options?: RequestInit): Promise<ReviewStatus> {
  const response = await fetch(url, { cache: 'no-store', ...options });
  if (!response.headers.get('content-type')?.includes('application/json') || response.status === 403) {
    if (!options?.method && (response.ok || [403, 404].includes(response.status))) {
      return { enabled: false, busy: false, error: null, saved: null };
    }
    throw new Error('評価の保存先に接続できませんでした。');
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '保存した評価を読み込めませんでした。');
  if (typeof data.enabled !== 'boolean' || typeof data.busy !== 'boolean' ||
      (data.saved !== null && !Array.isArray(data.saved?.topics))) throw new Error('保存した評価の形式を確認してください。');
  return data;
}

/** 5段階の点数。推定の点数と、採点できなかった項目は、数字の横に言葉で示す。 */
function Score({ score, estimated }: { score: number | null; estimated: boolean }) {
  const level = score === null ? 'none' : score >= 4 ? 'high' : score === 3 ? 'mid' : 'low';
  return <p className={`review-score ${level}`}>
    <span className="review-meter" aria-hidden="true">{[1, 2, 3, 4, 5].map((n) => <i key={n} className={score !== null && n <= score ? 'on' : undefined} />)}</span>
    {score === null ? <span>採点なし（判断材料がありません）</span> : <>
      <b>{score}<small> / 5</small></b>
      {estimated && <span className="review-estimated">推定</span>}
    </>}
  </p>;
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
      <Icon name="down" size={16} />
    </button>
    {/* 閉じているあいだは2行までの要約として見せ、文のどこを押しても開けるようにする。 */}
    {saved && topic.score !== undefined && <Score score={topic.score} estimated={Boolean(topic.estimated)} />}
    <p className="review-item-comment" onClick={open ? undefined : onToggle}>{saved ? topic.aiComment : topic.comment}</p>
    <div id={body} className="review-item-body" hidden={!open}>
      <h6>{saved ? '評価時の根拠' : '根拠'}<span className="review-finding">{topic.finding}</span></h6>
      <ul>{topic.evidence.map((line, i) => <li key={i}>{line}</li>)}</ul>
      <div className="review-check">
        <h6><Icon name="check" size={14} /> 確認したいこと</h6>
        <p>{topic.check}</p>
      </div>
      {topic.id === 'market' && <>
        <h6>比べ方</h6>
        <p>同じ市区町村・最寄り駅・建物種別・間取り・バス利用の有無で、面積±10%、築年数±10年、駅までの所要時間±5分の募集と比較します。</p>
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
  const query = new URLSearchParams({ id: p.id });
  for (const alias of p.aliases ?? []) query.append('alias', alias);
  const url = `${import.meta.env.BASE_URL}api/favorite-review?${query}`;
  const [status, setStatus] = useState<ReviewStatus | null>(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const sending = useRef(false);
  const startedFrom = useRef<string | null | undefined>(undefined);
  // null のあいだは既定の開き方に従う（一覧はAI評価があれば開く。各項目は「注意」だけ開く）。
  const [listOpen, setListOpen] = useState<boolean | null>(null);
  const [openIds, setOpenIds] = useState<Set<string> | null>(null);
  const [filter, setFilter] = useState<ReviewTone | null>(null);
  const heading = useId();
  const panel = useId();
  const busy = status?.busy ?? false;
  const saved = status?.saved;
  const market = useMemo(() => reviewFavorite(p, listings), [p, listings, p.direction]);
  const detail = state.status === 'ready' ? state.detail : null;
  const topics = evaluateTopics(p, detail, market);

  // 読み込みと進行状況の確認はすべてGET。リロード後もサーバーで実行中の一括評価を引き継ぐ。
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const next = await requestStatus(url, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (next.busy && startedFrom.current === undefined) startedFrom.current = next.saved?.savedAt ?? null;
        setStatus(next);
        setError('');
        if (next.busy) timer = setTimeout(read, 1000);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : '評価を読み込めませんでした。');
      }
    }
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [url, refresh]);

  async function start() {
    if (sending.current || busy || !status?.enabled) return;
    sending.current = true;
    startedFrom.current = saved?.savedAt ?? null;
    setSubmitting(true);
    setListOpen(true);
    setFilter(null);
    try {
      setStatus(await requestStatus(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        // address は、サーバーが周辺施設を地図データで調べるのに使う（無ければ調べない）。
        body: JSON.stringify({ previous: saved?.savedAt ?? null, topics, facts: reviewFacts(p, detail, market, c), address: p.address || undefined }),
      }));
      setError('');
      setRefresh((n) => n + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : '評価を開始できませんでした。');
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }

  const working = busy || submitting;
  const problem = error || status?.error;
  const canRun = Boolean(status?.enabled) && !error;
  const savedTime = saved && new Date(saved.savedAt).toLocaleString('ja-JP', { dateStyle: 'medium', timeStyle: 'short' });
  const justSaved = saved && startedFrom.current !== undefined && saved.savedAt !== startedFrom.current;

  const shown: Topic[] = saved?.topics ?? topics;
  const unscored = Boolean(saved) && saved!.topics.every((t) => t.score === undefined);
  const counts = REVIEW_TONES.map((t) => ({ ...t, count: shown.filter((x) => reviewTone(x.finding) === t.tone).length }));
  // 絞り込み中の区分が0件になったら（詳細の読み込みで結果が変わったときなど）、絞り込みを外す。
  const active = counts.find((c) => c.tone === filter && c.count > 0) ?? null;
  const visible = active ? shown.filter((t) => reviewTone(t.finding) === active.tone) : shown;
  const panelOpen = listOpen ?? (Boolean(saved) || working);
  const expanded = openIds ?? new Set(shown.filter((t) => reviewTone(t.finding) === 'warn').map((t) => t.id));
  const allOpen = visible.every((t) => expanded.has(t.id));

  function toggle(ids: string[], open: boolean) {
    const next = new Set(expanded);
    for (const id of ids) open ? next.add(id) : next.delete(id);
    setOpenIds(next);
  }

  return <section className="room-review" aria-labelledby={heading}>
    <header className="review-head">
      <h4 id={heading}><Icon name="spark" size={18} /> この部屋のAI評価</h4>
      {saved && <span className="review-badge"><Icon name="check" size={13} /> AI評価済み</span>}
    </header>
    <p className="review-lead">{!status && !error ? '保存した評価を確認中…'
      : saved ? `${savedTime} にAIが評価しました。${unscored ? '点数のない以前の形式です。再評価すると、項目ごとに点数が付きます。' : ''}`
      : `掲載情報から${topics.length}項目を自動でチェックしました。${status?.enabled ? 'AIに頼むと、項目ごとに5段階の点数とコメントが付きます。' : ''}`}</p>

    <div className="review-summary" role="group" aria-label="結果の内訳（押すと絞り込み）">
      {counts.map((c) => <button type="button" key={c.tone} className={`review-count tone-${c.tone}`} disabled={!c.count}
        aria-pressed={active?.tone === c.tone} onClick={() => { setFilter(active?.tone === c.tone ? null : c.tone); setListOpen(true); }}>
        <span className={`review-mark tone-${c.tone}`} aria-hidden="true">{c.mark}</span>
        <span className="review-count-label">{c.label}</span>
        <b>{c.count}<small>項目</small></b>
      </button>)}
    </div>

    {canRun && !saved && !working && <div className="review-cta">
      <button type="button" className="btn primary" onClick={start} disabled={state.status === 'loading'}>
        <Icon name="spark" size={18} /> 10項目をAIで評価する
      </button>
      <small>{state.status === 'loading' ? '募集元の詳細情報を読み込み中…' : '掲載情報と通勤時間・家賃の上限をOpenAIに1回送ります。周辺施設は、住所から地図データで調べます。数十秒かかることがあります。'}</small>
    </div>}
    <div role="status" className={working ? 'review-status working' : 'review-status'}>
      {working ? <>
        <span className="review-progress" />
        <b>AIが10項目を評価しています…</b>
        <span>数十秒かかることがあります。この画面を閉じても処理は続きます。</span>
      </> : justSaved && !problem ? <><Icon name="check" size={16} /> 評価が完了し、保存しました。</> : null}
    </div>
    {status && !status.enabled && <p className="review-note">新しい評価を生成するには、APIキーを設定したPCのローカル版で開いてください。</p>}
    {problem && <div className="review-error" role="alert">
      <p>{problem} {saved && '前回の評価は保存されています。'}</p>
      {error && <button type="button" className="link-btn" onClick={() => setRefresh((n) => n + 1)}>保存状況を再読み込み</button>}
    </div>}

    <div className="review-list-head">
      <button type="button" className="review-toggle" aria-expanded={panelOpen} aria-controls={panel} onClick={() => setListOpen(!panelOpen)}>
        <Icon name={panelOpen ? 'down' : 'right'} size={16} />
        {active ? `「${active.label}」の${visible.length}項目` : saved ? `${shown.length}項目のAIコメント` : `${shown.length}項目の自動チェック`}
      </button>
      {panelOpen && <button type="button" className="link-btn" onClick={() => toggle(visible.map((t) => t.id), !allOpen)}>
        {allOpen ? 'すべて閉じる' : 'すべて開く'}
      </button>}
    </div>
    <div id={panel} hidden={!panelOpen} className={`review-list${working ? ' working' : ''}${justSaved ? ' fresh' : ''}`}>
      {REVIEW_GROUPS.map((group) => {
        const items = visible.filter((t) => group.ids.includes(t.id));
        return items.length > 0 && <section key={group.title}>
          <h5 className="review-group">{group.title}</h5>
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
      <small>点数とコメントは、AIが掲載情報から付けたものです。「推定」は、構造や築年などの一般的な傾向から補った点数です。契約の前に、募集元の最新の条件を確認してください。</small>
      {saved.map && <small>周辺施設は「{saved.map.place}」の中心から検索しました。地図データ © OpenStreetMap contributors／住所検索は国土地理院。</small>}
      {saved.facts && <details className="review-facts">
        <summary>AIに渡した情報を見る{saved.model && `（${saved.model}）`}</summary>
        <ul>{saved.facts.map((line, i) => <li key={i}>{line}</li>)}</ul>
      </details>}
      {canRun && <div className="review-again">
        <button type="button" className="btn ghost small" onClick={start} disabled={working || state.status === 'loading'}>
          <Icon name="refresh" size={16} /> {working ? '評価中…' : '再評価する'}
        </button>
        <small>OpenAIをもう1回呼び出します。</small>
      </div>}
    </footer>}
  </section>;
}
