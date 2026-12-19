import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FilterPanel, CommuteRow } from './components/FilterPanel';
import { Icon } from './components/Icon';
import { CommutePicker, LocationPicker } from './components/Pickers';
import { PropertyCard } from './components/PropertyCard';
import { PropertyDetail } from './components/PropertyDetail';
import { ShareSheet } from './components/ShareSheet';
import { WardMap } from './components/WardMap';
import { CostSim } from './components/CostSim';
import { CheckSummary, ChecklistSheet } from './components/ChecklistSheet';
import { Sheet } from './components/Sheet';
import { dataset, remoteStatus, truncationNote } from './data/dataset';
import { SOURCE_LABEL, type Source } from './data/properties';
import {
  DEFAULTS,
  annotate,
  chips,
  cleared,
  floorLabel,
  fromParams,
  hasConditionParams,
  man,
  normalize,
  search,
  sortHits,
  sortOptions,
  toParams,
  type Conditions,
  type Hit,
  type SortKey,
  type Who,
} from './lib/conditions';
import { HistorySheet } from './components/HistorySheet';
import { SavedSheet } from './components/SavedSheet';
import { ReviewBatch } from './components/ReviewBatch';
import { board, initialBoard } from './lib/board';
import { createCondSync } from './lib/cond-sync';
import { useFavorites, useVisits } from './lib/favorites';
import { checkKey, hasContent, useChecks } from './lib/checks';
import { useNearbyCollector } from './lib/nearby-collect';
import { useSavedConds } from './lib/saved';
import { DRAFT_DAYS, draftRoomIds, findDrafts, useDraftSkips } from './lib/drafts';

type View = 'search' | 'fav' | 'draft' | 'map' | 'cost' | 'shared';

/** URL の v= に残す画面（さがす以外のタブ） */
const TAB_VIEWS: View[] = ['fav', 'draft', 'map', 'cost'];

type ShareTarget = { kind: 'search' } | { kind: 'room'; id: string } | { kind: 'list'; ids: string[] };

type Overlay =
  | { t: 'filter'; section?: string }
  | { t: 'loc'; tab: 'area' | 'line' }
  | { t: 'commute'; who: Who }
  | { t: 'room'; id: string }
  | { t: 'check'; id: string }
  | { t: 'history' }
  | { t: 'saved' }
  | ({ t: 'share' } & ShareTarget);

/** history.state に重ねて開いている画面を持たせ、戻るボタンで 1 枚ずつ閉じられるようにする */
interface HState {
  stack: Overlay[];
  pushed?: boolean;
}

const PAGE = 20;

function readHState(): HState | null {
  const s = history.state as HState | null;
  if (!s || !Array.isArray(s.stack)) return null;
  // 旧版のお気に入り評価シートは、履歴から復元しない。
  return { ...s, stack: s.stack.filter((entry: { t: string }) => entry.t !== 'review') };
}

function parseLocation() {
  const q = new URLSearchParams(location.search);
  const { byId } = dataset();
  const ids = (q.get('ids') ?? '').split('.').filter((id) => byId.has(id));
  const room = q.get('room');
  const v = q.get('v');
  const view: View = ids.length ? 'shared' : TAB_VIEWS.find((t) => t === v) ?? 'search';
  return { cond: fromParams(q), ids, view, room: room && byId.has(room) ? room : null };
}

function buildUrl(c: Conditions, o: { view: View; ids: string[]; room: string | null }): string {
  const q = toParams(c);
  if (TAB_VIEWS.includes(o.view)) q.set('v', o.view);
  if (o.view === 'shared' && o.ids.length) q.set('ids', o.ids.join('.'));
  if (o.room) q.set('room', o.room);
  const s = q.toString();
  return `${location.origin}${location.pathname}${s ? `?${s}` : ''}`;
}

/** クエリ文字列を、いまのデータに照らして決まった形にそろえる（無効な値を落とし、並びを一定にする） */
const canonQuery = (query: string) => toParams(fromParams(new URLSearchParams(query))).toString();

/** 共有ボードの条件の控え（ボードを読めなかったときの表示用） */
const LOCAL_COND = 'futaribeya:cond';

function readLocalCond(): string | null {
  try {
    return localStorage.getItem(LOCAL_COND);
  } catch {
    return null;
  }
}

function writeLocalCond(query: string) {
  try {
    localStorage.setItem(LOCAL_COND, query);
  } catch {
    // 保存できなくても動作には影響しない
  }
}

function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return matches;
}

function updatedLabel(iso: string): string {
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function App() {
  const data = dataset();
  const [init] = useState(() => {
    const parsed = parseLocation();
    // 共有ボードを使っているときは、そこに保存された条件が基準になる。
    // 条件の付いた共有リンクで開いたときだけ、そのリンクの条件で表示する（その時点ではボードには保存しない）。
    const linked = hasConditionParams(new URLSearchParams(location.search));
    if (board() && !linked) {
      const state = initialBoard();
      // ボードを読めなかったとき（圏外など）は、この端末に控えてある条件を使う
      const saved = state ? state.cond : readLocalCond();
      if (saved != null) parsed.cond = fromParams(new URLSearchParams(saved));
    }
    return { ...parsed, linked };
  });
  /** 共有ボードを使っているか */
  const shared = board() !== null;
  const [cond, setCond] = useState<Conditions>(init.cond);
  const [view, setView] = useState<View>(init.view);
  const [sharedIds, setSharedIds] = useState<string[]>(init.ids);
  const [stack, setStack] = useState<Overlay[]>(() => readHState()?.stack ?? (init.room ? [{ t: 'room', id: init.room }] : []));
  const [limit, setLimit] = useState(PAGE);
  const [toast, setToast] = useState<string | null>(null);

  // 共有ボードとの条件の同期。ほかの端末の変更を取り込んだら、画面の条件を差し替える
  const adopt = useRef<(query: string, why: 'remote' | 'merged') => void>(() => {});
  adopt.current = (query, why) => {
    setCond(fromParams(new URLSearchParams(query)));
    setToast(why === 'remote' ? 'ほかの端末で変更された条件を反映しました' : '共有中の条件に、いまの変更を反映しました');
  };
  const [sync] = useState(() => {
    const client = board();
    if (!client) return null;
    return createCondSync({
      client,
      initial: initialBoard(),
      start: toParams(init.cond).toString(),
      pinned: init.linked,
      canon: canonQuery,
      onAdopt: (query, why) => adopt.current(query, why),
      remember: writeLocalCond,
    });
  });
  const favs = useFavorites(setToast, sync?.refresh);
  const visits = useVisits(setToast, sync?.refresh);
  // 内見チェック（内見した部屋ごとのチェックリスト。lib/checks.ts）
  const checks = useChecks(setToast, sync?.refresh);
  /** お気に入りの画面で、お気に入りと内見予定のどちらを出すか */
  const [favTab, setFavTab] = useState<'fav' | 'visit'>('fav');
  const saved = useSavedConds(setToast);
  const isDesktop = useMedia('(min-width: 960px)');
  const closing = useRef(false);

  // ---- 重ねて開く画面（絞り込み・詳細・共有など）と履歴 ----

  const stackRef = useRef(stack);
  stackRef.current = stack;

  const open = useCallback((o: Overlay) => {
    const next = [...stackRef.current, o];
    history.pushState({ stack: next, pushed: true } satisfies HState, '');
    setStack(next);
  }, []);

  const close = useCallback(() => {
    if (readHState()?.pushed) {
      if (closing.current) return;
      closing.current = true;
      history.back();
    } else {
      setStack((cur) => cur.slice(0, -1));
    }
  }, []);

  useEffect(() => {
    const onPop = () => {
      closing.current = false;
      setStack(readHState()?.stack ?? []);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const top = stack[stack.length - 1];
  const openRoom = [...stack].reverse().find((o) => o.t === 'room');
  const roomId = openRoom?.t === 'room' ? openRoom.id : null;

  // 開いている画面を常に URL に映す。
  // 共有ボードを使っていないときは条件も URL に映す（その URL がそのまま共有リンクになる）。
  // 使っているときは条件を URL に残さない。残すと、再読み込みのたびに URL の古い条件が優先され、
  // ほかの人がボードに保存した条件が反映されなくなるため。
  useEffect(() => {
    const state: HState = { stack, pushed: readHState()?.pushed };
    history.replaceState(state, '', buildUrl(shared ? DEFAULTS : cond, { view, ids: sharedIds, room: roomId }));
  }, [cond, view, sharedIds, stack, roomId, shared]);

  useEffect(() => {
    document.body.classList.toggle('locked', stack.length > 0);
  }, [stack.length]);

  useEffect(() => {
    if (!stack.length) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stack.length, close]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(t);
  }, [toast]);

  // ---- 検索 ----

  const hits = useMemo(() => search(cond), [cond]);
  const activeChips = useMemo(() => chips(cond), [cond]);

  const listOf = useCallback(
    (ids: string[]): Hit[] =>
      sortHits(
        ids.flatMap((id) => {
          const p = data.byId.get(id);
          return p ? [annotate(p, cond)] : [];
        }),
        cond.sort,
      ),
    [cond, data],
  );

  // お気に入りの ID を、いまのデータでの ID に直したもの。
  // 別のサイトの同じ部屋とまとめられて ID が変わった物件も、同じお気に入りとして扱うため。
  const currentId = useCallback((id: string) => data.byId.get(id)?.id ?? id, [data]);
  const favIds = useMemo(() => [...new Set(favs.ids.map(currentId))], [favs.ids, currentId]);
  const visitIds = useMemo(() => [...new Set(visits.ids.map(currentId))], [visits.ids, currentId]);

  // ドラフト: お気に入りに似た条件の新着物件（lib/drafts.ts）
  const draftSkips = useDraftSkips();
  const favRooms = useMemo(() => favIds.flatMap((id) => data.byId.get(id) ?? []), [favIds, data]);
  const drafts = useMemo(() => findDrafts(data.properties, favRooms, new Set(draftSkips.ids)), [data, favRooms, draftSkips.ids]);
  // お気に入りとドラフトの部屋の周辺施設を、まだ調べていないものから集めてクラウドに残す（lib/nearby-collect.ts）。
  // お気に入りを先に調べる。ドラフトでまとめた同じ建物の部屋は住所が同じなので、地図データを調べるのは 1 回で済む。
  const draftRooms = useMemo(() => drafts.flatMap((m) => [m.p, ...m.others]), [drafts]);
  const nearbyRooms = useMemo(() => [...favRooms, ...draftRooms], [favRooms, draftRooms]);
  useNearbyCollector(nearbyRooms);
  const draftRoomSet = useMemo(() => new Set(draftRooms.map((p) => p.id)), [draftRooms]);
  // 見送った物件のうち、見送っていなければいまもドラフトに出るもの（「戻す」の対象）
  // （同じ建物・同じ間取りでまとめた 1 件を 1 件と数える）
  const skippedDrafts = useMemo(() => {
    if (!draftSkips.ids.length) return { count: 0, ids: [] };
    const skipped = new Set(draftSkips.ids);
    const groups = findDrafts(data.properties, favRooms, new Set()).map((m) => draftRoomIds(m).filter((id) => skipped.has(id)));
    return { count: groups.filter((ids) => ids.length).length, ids: groups.flat() };
  }, [data, favRooms, draftSkips.ids]);
  const draftById = useMemo(() => new Map(drafts.map((m) => [m.p.id, m])), [drafts]);

  // 費用シミュレータで比べる部屋: お気に入りと内見予定（components/CostSim.tsx）
  const costRooms = useMemo(
    () => [...new Set([...favIds, ...visitIds])].flatMap((id) => data.byId.get(id) ?? []),
    [favIds, visitIds, data],
  );

  const list = useMemo(
    () =>
      view === 'search' ? hits
      : view === 'fav' ? listOf(favTab === 'visit' ? visitIds : favIds)
      : view === 'draft' ? drafts.map((m) => annotate(m.p, cond))
      : listOf(sharedIds.map(currentId)),
    [view, hits, listOf, favIds, favTab, visitIds, drafts, cond, sharedIds, currentId],
  );

  const resetKey = `${view}|${favTab}|${toParams(cond).toString()}`;
  useEffect(() => setLimit(PAGE), [resetKey]);

  const change = useCallback((next: Conditions) => setCond(normalize(next)), []);

  // 条件を変えたら、少し待ってから共有ボードに保存する（開いただけでは保存しない）。
  // 保存のしかた（最新を読み直して、変えた項目だけを反映する）は lib/cond-sync.ts。
  const condQuery = toParams(cond).toString();
  const saveFailed = useRef(false);

  const saveCondNow = useCallback(() => {
    sync?.save().then(
      () => {
        saveFailed.current = false;
      },
      () => {
        // 保存できなくても検索は続けられる。次にボードを読めたときに保存し直す
        if (!saveFailed.current) setToast('条件を保存できませんでした。通信状況を確認してください');
        saveFailed.current = true;
      },
    );
  }, [sync]);

  useEffect(() => {
    if (!sync) return;
    sync.setLocal(condQuery);
    if (!sync.dirty) return;
    const timer = window.setTimeout(saveCondNow, 1000);
    return () => window.clearTimeout(timer);
  }, [condQuery, sync, saveCondNow]);

  // 保存を待っている間に再読み込みやタブの切り替えをされても、変更を取りこぼさない
  useEffect(() => {
    if (!sync) return;
    const onLeave = () => sync.flush();
    const onHide = () => {
      if (document.hidden) sync.flush();
    };
    window.addEventListener('pagehide', onLeave);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', onLeave);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [sync]);

  // 起動時にボードを読めなかったときは、少し待って読み直す（その後は 30 秒ごとの読み直しに任せる）
  useEffect(() => {
    if (!sync || sync.synced) return;
    const timers = [3000, 10000].map((ms) =>
      window.setTimeout(() => {
        if (!sync.synced) sync.refresh().catch(() => {});
      }, ms),
    );
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [sync]);

  // 条件を見せるためのリンク（検索結果の共有）以外には、条件を付けない。
  // 共有ボードを使っている相手は、開けばボードの条件になるため。古い条件の付いたリンクが出回るのも防ぐ。
  const linkCond = shared ? DEFAULTS : cond;

  const goView = (v: View) => {
    setView(v);
    if (v !== 'shared') setSharedIds([]);
    window.scrollTo({ top: 0 });
  };

  const toggleFav = (id: string) => {
    // 古い ID で保存されている分も含めて外す
    const stored = favs.ids.filter((x) => currentId(x) === id);
    if (stored.length) {
      favs.removeMany(stored);
      return;
    }
    setToast('お気に入りに追加しました');
    favs.toggle(id);
  };

  const toggleVisit = (id: string) => {
    // 古い ID で保存されている分も含めて外す
    const stored = visits.ids.filter((x) => currentId(x) === id);
    if (stored.length) {
      visits.removeMany(stored);
      return;
    }
    setToast('内見予定に入れました');
    visits.toggle(id);
  };

  const shareCurrent = () => {
    if (view === 'search' || view === 'map') open({ t: 'share', kind: 'search' });
    else if (view === 'fav') {
      const ids = (favTab === 'visit' ? visitIds : favIds).filter((id) => data.byId.has(id));
      if (ids.length) open({ t: 'share', kind: 'list', ids });
      else setToast(favTab === 'visit' ? '内見予定の部屋をまとめて共有できます' : 'お気に入りに追加した部屋をまとめて共有できます');
    } else if (view === 'draft') {
      if (drafts.length) open({ t: 'share', kind: 'list', ids: drafts.map((m) => m.p.id) });
      else setToast('ドラフトに入った部屋をまとめて共有できます');
    } else if (view === 'cost') {
      if (costRooms.length) open({ t: 'share', kind: 'list', ids: costRooms.map((p) => p.id) });
      else setToast('お気に入りや内見予定の部屋をまとめて共有できます');
    } else open({ t: 'share', kind: 'list', ids: sharedIds });
  };

  const focusSection = (section: string) => {
    if (isDesktop) document.getElementById(`sec-${section}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    else open({ t: 'filter', section });
  };

  const shareInfo = (o: ShareTarget) => {
    if (o.kind === 'room') {
      const p = data.byId.get(o.id);
      const acc = p?.access[0];
      return {
        heading: 'この部屋を共有',
        text: p && acc ? `${p.name}｜${p.layout}・${man(p.rent)}万円・${acc.station}駅 徒歩${acc.walk}分` : '',
        url: buildUrl(linkCond, { view: 'search', ids: [], room: o.id }),
      };
    }
    if (o.kind === 'list') {
      return {
        heading: 'リストを共有',
        text: `気になる部屋を${o.ids.length}件まとめたよ。見てみて！`,
        url: buildUrl(linkCond, { view: 'shared', ids: o.ids, room: null }),
      };
    }
    const labels = activeChips.map((x) => x.label).slice(0, 6).join('／');
    return {
      heading: '検索結果を共有',
      text: `ふたりで住む部屋、この条件で${hits.length.toLocaleString('ja-JP')}件あったよ${labels ? `（${labels}）` : ''}`,
      url: buildUrl(cond, { view: 'search', ids: [], room: null }),
    };
  };

  const filterPanel = (
    <FilterPanel
      c={cond}
      onChange={change}
      onPickCommute={(who) => open({ t: 'commute', who })}
      onPickLocation={(tab) => open({ t: 'loc', tab })}
      onHistory={sync ? () => open({ t: 'history' }) : undefined}
      onSaved={() => open({ t: 'saved' })}
      savedCount={saved.list.length}
    />
  );

  const sorts = sortOptions(cond);
  const shown = list.slice(0, limit);
  const unsavedShared = [...new Set(sharedIds.map(currentId))].filter((id) => !favIds.includes(id));
  // お気に入りのうち、募集が終わるなどして今のデータに無いもの
  const goneFavs = favs.ids.filter((id) => !data.byId.has(id));
  const goneVisits = visits.ids.filter((id) => !data.byId.has(id));
  // 内見チェックのうち、部屋が今のデータに無いもの（メモを見返せるように、物件名の控えで出す）
  const goneChecks = Object.entries(checks.docs).filter(([id, doc]) => !data.byId.has(id) && hasContent(doc));
  /** お気に入りの画面でいま出しているリスト（お気に入りか内見予定） */
  const favList = favTab === 'visit' ? { gone: goneVisits, remove: visits.removeMany } : { gone: goneFavs, remove: favs.removeMany };
  const cutNote = truncationNote(data.scope);
  /** いまのデータに入っている掲載元（決まった順） */
  const sources = useMemo(() => {
    const present = new Set(data.properties.map((p) => p.source));
    return (Object.keys(SOURCE_LABEL) as Source[]).filter((s) => present.has(s));
  }, [data]);
  const sourceNames = sources.map((s) => SOURCE_LABEL[s]).join('・');

  return (
    <div className="app">
      <header className="top">
        <div className="top-inner">
          <button type="button" className="logo" onClick={() => goView('search')}>
            <span className="logo-mark" aria-hidden="true">
              <i className="a" />
              <i className="b" />
            </span>
            ふたりべや
            <small>同棲の部屋さがし</small>
          </button>
          <nav className="tabs" aria-label="メインメニュー">
            <button type="button" className={view === 'search' ? 'on' : ''} aria-current={view === 'search'} onClick={() => goView('search')}>
              <Icon name="search" size={22} />
              さがす
            </button>
            <button type="button" className={view === 'fav' ? 'on' : ''} aria-current={view === 'fav'} onClick={() => goView('fav')}>
              <span className="tab-icon">
                <Icon name="heart" size={22} filled={view === 'fav'} />
                {favIds.length > 0 && <span className="count-badge">{favIds.length}</span>}
              </span>
              お気に入り
            </button>
            <button type="button" className={view === 'draft' ? 'on' : ''} aria-current={view === 'draft'} onClick={() => goView('draft')}>
              <span className="tab-icon">
                <Icon name="bookmark" size={22} />
                {drafts.length > 0 && <span className="count-badge">{drafts.length > 99 ? '99+' : drafts.length}</span>}
              </span>
              ドラフト
            </button>
            <button type="button" className={view === 'map' ? 'on' : ''} aria-current={view === 'map'} onClick={() => goView('map')}>
              <Icon name="map" size={22} />
              マップ
            </button>
            <button type="button" className={view === 'cost' ? 'on' : ''} aria-current={view === 'cost'} onClick={() => goView('cost')}>
              <Icon name="yen" size={22} />
              費用
            </button>
            <button type="button" onClick={shareCurrent}>
              <Icon name="share" size={22} />
              共有
            </button>
          </nav>
        </div>
      </header>

      <div className={view === 'search' ? 'layout with-side' : 'layout'}>
        {isDesktop && view === 'search' && (
          <aside className="side" aria-label="検索条件">
            <div className="side-head">
              <h2>検索条件</h2>
              {activeChips.length > 0 && (
                <button type="button" className="link-btn" onClick={() => change(cleared(cond))}>
                  すべて解除
                </button>
              )}
            </div>
            {filterPanel}
          </aside>
        )}

        <main>
          {view === 'search' && (
            <>
              <h1 className="sr-only">同棲の部屋さがし</h1>

              {!isDesktop && !(cond.commuteA && cond.commuteB) && (
                <section className="quick">
                  <h2>ふたりの通勤先から探す</h2>
                  <p>それぞれの職場・学校の最寄り駅を選ぶと、どちらにも通いやすい部屋が見つかります。</p>
                  <CommuteRow who="A" value={cond.commuteA} onPick={() => open({ t: 'commute', who: 'A' })} onChange={(v) => change({ ...cond, commuteA: v })} />
                  <CommuteRow who="B" value={cond.commuteB} onPick={() => open({ t: 'commute', who: 'B' })} onChange={(v) => change({ ...cond, commuteB: v })} />
                </section>
              )}

              <div className="condbar">
                {!isDesktop && (
                  <button type="button" className="filter-btn" onClick={() => open({ t: 'filter' })}>
                    <Icon name="sliders" size={18} />
                    絞り込み
                    {activeChips.length > 0 && <span className="count-badge">{activeChips.length}</span>}
                  </button>
                )}
                <div className="cchips">
                  {activeChips.map((chip) => (
                    <span className="cchip" key={chip.key}>
                      <button type="button" className="cchip-label" onClick={() => focusSection(chip.section)}>
                        {chip.label}
                      </button>
                      <button type="button" className="cchip-x" aria-label={`${chip.label}を解除`} onClick={() => change(chip.remove(cond))}>
                        <Icon name="close" size={14} />
                      </button>
                    </span>
                  ))}
                  {activeChips.length === 0 && <span className="cchip-empty">条件を追加して絞り込めます</span>}
                </div>
              </div>
            </>
          )}

          {view === 'fav' && (
            <div className="page-head">
              <h1>お気に入り</h1>
              <p>
                {favs.shared
                  ? 'ふたりで共有しているリストです。どちらかが追加・削除すると、もう一方にも反映されます。'
                  : 'この端末に保存されています。リストごとパートナーに共有できます。'}
              </p>
              <div className="seg fav-tabs" role="tablist" aria-label="出すリスト">
                <button type="button" role="tab" aria-selected={favTab === 'fav'} className={favTab === 'fav' ? 'on' : ''} onClick={() => setFavTab('fav')}>
                  <Icon name="heart" size={16} filled={favTab === 'fav'} />
                  お気に入り {favIds.length}
                </button>
                <button type="button" role="tab" aria-selected={favTab === 'visit'} className={favTab === 'visit' ? 'on' : ''} onClick={() => setFavTab('visit')}>
                  <Icon name={favTab === 'visit' ? 'calendar-check' : 'calendar'} size={16} />
                  内見予定 {visitIds.length}
                </button>
              </div>
              {list.length > 0 && (
                <button type="button" className="btn primary small" onClick={shareCurrent}>
                  <Icon name="share" size={18} />
                  このリストを共有
                </button>
              )}
              {favList.gone.length > 0 && (
                <p className="gone-note">
                  {favList.gone.length}件は募集が終わったか、取得範囲から外れたため表示できません。
                  <button type="button" className="link-btn" onClick={() => favList.remove(favList.gone)}>
                    リストから外す
                  </button>
                </p>
              )}
              {favTab === 'visit' && goneChecks.length > 0 && (
                <div className="gone-checks">
                  <span>いまのデータに無い部屋の内見チェック</span>
                  {goneChecks.map(([id, doc]) => (
                    <button type="button" key={id} onClick={() => open({ t: 'check', id })}>
                      {doc.name || '名前のない部屋'}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {view === 'draft' && (
            <div className="page-head">
              <h1>ドラフト</h1>
              <p>
                お気に入りに似た条件の新着物件です（初めて見つけてから{DRAFT_DAYS}日以内）。毎日の取得で見つかった部屋が自動で入ります。
                気に入ったら ♡ でお気に入りへ、合わなければ「見送る」で外せます。
              </p>
              <p className="draft-rule">
                似ている条件: 建物の種類と間取りが同じ／同じ駅（徒歩はお気に入り＋5分まで）／管理費込みの月額±10%／面積±15%／築年数±10年
              </p>
              {skippedDrafts.count > 0 && (
                <p className="gone-note">
                  見送った部屋が{skippedDrafts.count}件あります。
                  <button type="button" className="link-btn" onClick={() => draftSkips.restoreAll(skippedDrafts.ids)}>
                    ドラフトに戻す
                  </button>
                </p>
              )}
            </div>
          )}

          {view === 'fav' && (
            <ReviewBatch
              rooms={list.map((h) => h.p)}
              listings={data.properties}
              c={cond}
              onOpen={(id) => open({ t: 'room', id })}
            />
          )}

          {view === 'shared' && (
            <div className="page-head shared">
              <h1>共有された部屋リスト</h1>
              <p>気になる部屋はお気に入りに入れておくと、あとで見返せます。</p>
              <div className="page-actions">
                <button
                  type="button"
                  className="btn primary small"
                  disabled={unsavedShared.length === 0}
                  onClick={() => {
                    favs.addMany(unsavedShared);
                    setToast(`${unsavedShared.length}件をお気に入りに追加しました`);
                  }}
                >
                  <Icon name="heart" size={18} />
                  {unsavedShared.length ? 'すべてお気に入りに追加' : 'すべて追加済み'}
                </button>
                <button type="button" className="btn ghost small" onClick={() => goView('search')}>
                  <Icon name="search" size={18} />
                  ほかの部屋もさがす
                </button>
              </div>
            </div>
          )}

          {view === 'map' && (
            <WardMap
              c={cond}
              onSearchWard={(ward) => {
                change({ ...cond, areas: [ward], stations: [] });
                goView('search');
              }}
            />
          )}

          {view === 'cost' && (
            <CostSim
              rooms={costRooms}
              visitIds={visitIds}
              wide={isDesktop}
              onOpen={(id) => open({ t: 'room', id })}
              onSearch={() => goView('search')}
            />
          )}

          {view !== 'map' && view !== 'cost' && (
            <>
              <div className="toolbar">
                <p className="count" aria-live="polite">
                  <b>{list.length.toLocaleString('ja-JP')}</b>件
                </p>
                {list.length > 1 && view !== 'draft' && (
                  <label className="sort">
                    <span className="sr-only">並び替え</span>
                    <select className="sel small" value={cond.sort} onChange={(e) => change({ ...cond, sort: e.target.value as SortKey })}>
                      {sorts.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              {sources.length > 1 && list.length > 0 && (
                <p className="legend" aria-label="カードの色の意味">
                  {sources.map((s) => (
                    <span key={s}>
                      <i className={s} />
                      {SOURCE_LABEL[s]}
                    </span>
                  ))}
                </p>
              )}

              {list.length === 0 ? (
                view === 'search' ? (
                  <div className="empty">
                    <h2>条件に合う部屋が見つかりませんでした</h2>
                    <p>条件をひとつ外すと見つかるかもしれません。</p>
                    <div className="chips center">
                      {activeChips.map((chip) => (
                        <button type="button" className="chip" key={chip.key} onClick={() => change(chip.remove(cond))}>
                          {chip.label}
                          <Icon name="close" size={14} />
                        </button>
                      ))}
                    </div>
                    <button type="button" className="btn ghost small" onClick={() => change(cleared(cond))}>
                      すべての条件を解除
                    </button>
                  </div>
                ) : view === 'draft' ? (
                  <div className="empty">
                    <h2>ドラフトはまだありません</h2>
                    <p>
                      {favRooms.length
                        ? `お気に入りに似た新着物件が見つかると、ここに入ります（初めて見つけてから${DRAFT_DAYS}日以内の物件）。`
                        : 'お気に入りに部屋を入れると、それに似た新着物件がここに入ります。'}
                    </p>
                    {!favRooms.length && (
                      <button type="button" className="btn primary small" onClick={() => goView('search')}>
                        <Icon name="search" size={18} />
                        部屋をさがす
                      </button>
                    )}
                  </div>
                ) : view === 'fav' && favTab === 'visit' ? (
                  <div className="empty">
                    <h2>内見予定の部屋はまだありません</h2>
                    <p>部屋のカードや詳細にあるカレンダーのボタンを押すと、ここに入ります。お気に入りに入れていない部屋にも付けられます。</p>
                    <button type="button" className="btn ghost small" onClick={() => setFavTab('fav')}>
                      <Icon name="heart" size={18} />
                      お気に入りを見る
                    </button>
                  </div>
                ) : (
                  <div className="empty">
                    <h2>お気に入りはまだありません</h2>
                    <p>気になる部屋の ♡ を押すと、ここに保存されます。</p>
                    <button type="button" className="btn primary small" onClick={() => goView('search')}>
                      <Icon name="search" size={18} />
                      部屋をさがす
                    </button>
                  </div>
                )
              ) : (
                <>
                  <div className="cards">
                    {shown.map((h) => {
                      const card = (
                        <PropertyCard
                          key={h.p.id}
                          hit={h}
                          c={cond}
                          href={buildUrl(linkCond, { view: 'search', ids: [], room: h.p.id })}
                          fav={favIds.includes(h.p.id)}
                          visit={visitIds.includes(h.p.id)}
                          office={view === 'fav' || view === 'draft' || cond.sort === 'office'}
                          onFav={() => toggleFav(h.p.id)}
                          onVisit={() => toggleVisit(h.p.id)}
                          onOpen={() => open({ t: 'room', id: h.p.id })}
                        />
                      );
                      if (view === 'fav') {
                        // 内見予定の部屋と、チェックを入力してある部屋には、内見チェックの進み具合を出す
                        const doc = checks.docs[checkKey(checks.docs, h.p)];
                        if (!visitIds.includes(h.p.id) && !hasContent(doc)) return card;
                        return (
                          <div className="draft-item" key={h.p.id}>
                            {card}
                            <CheckSummary doc={doc} onOpen={() => open({ t: 'check', id: h.p.id })} />
                          </div>
                        );
                      }
                      const match = view === 'draft' ? draftById.get(h.p.id) : undefined;
                      if (!match) return card;
                      return (
                        <div className="draft-item" key={h.p.id}>
                          {card}
                          <div className="draft-why">
                            <button type="button" className="draft-like" onClick={() => open({ t: 'room', id: match.like.id })}>
                              <Icon name="heart" size={14} filled />
                              <span>
                                「{match.like.name}」に似ています：{match.reasons.join('・')}
                              </span>
                            </button>
                            <button type="button" className="btn ghost small" onClick={() => draftSkips.skip(draftRoomIds(match))}>
                              {match.others.length ? 'まとめて見送る' : '見送る'}
                            </button>
                          </div>
                          {match.others.length > 0 && (
                            <div className="draft-others">
                              <span>同じ建物・同じ間取りの新着がほかに{match.others.length}室</span>
                              {[...match.others].sort((a, b) => (a.floor ?? 0) - (b.floor ?? 0) || a.rent - b.rent).map((q) => (
                                <button type="button" className="draft-other" key={q.id} onClick={() => open({ t: 'room', id: q.id })}>
                                  {floorLabel(q)} {q.area}㎡ {man(q.rent + q.fee)}万円
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {list.length > limit && (
                    <button type="button" className="btn ghost more" onClick={() => setLimit(limit + PAGE)}>
                      さらに表示する（残り{(list.length - limit).toLocaleString('ja-JP')}件）
                    </button>
                  )}
                </>
              )}
            </>
          )}

          {data.updatedAt && (
            <p className="data-note">
              {sourceNames}の掲載情報（{updatedLabel(data.updatedAt)} 取得・{data.properties.length.toLocaleString('ja-JP')}件）を表示しています。
              自分たちだけで使うためのデータです。{remoteStatus() === 'ok' && 'このページは、鍵を持つ端末でだけ物件を表示します。'}通勤時間は概算です。
              {cutNote && ` ${cutNote}`}
            </p>
          )}
        </main>
      </div>

      {stack.map((o, i) => {
        const key = `${i}-${o.t}`;
        switch (o.t) {
          case 'filter':
            return (
              <FilterSheet key={key} section={o.section} count={hits.length} canClear={activeChips.length > 0} onClear={() => change(cleared(cond))} onClose={close}>
                {filterPanel}
              </FilterSheet>
            );
          case 'loc':
            return <LocationPicker key={key} c={cond} tab={o.tab} count={hits.length} onChange={change} onClose={close} />;
          case 'commute': {
            const field = o.who === 'A' ? 'commuteA' : 'commuteB';
            return (
              <CommutePicker
                key={key}
                who={o.who}
                current={cond[field]?.station ?? null}
                onPick={(station) => {
                  change({ ...cond, [field]: { station, max: cond[field]?.max ?? null } });
                  close();
                }}
                onClose={close}
              />
            );
          }
          case 'room': {
            const p = data.byId.get(o.id);
            if (!p) return null;
            const checkDoc = checks.docs[checkKey(checks.docs, p)];
            return (
              <PropertyDetail
                key={`${key}-${p.id}`}
                p={p}
                listings={data.properties}
                onOpenRoom={(id) => open({ t: 'room', id })}
                c={cond}
                fav={favIds.includes(p.id)}
                visit={visitIds.includes(p.id)}
                nearby={favIds.includes(p.id) || draftRoomSet.has(p.id)}
                onFav={() => toggleFav(p.id)}
                onVisit={() => toggleVisit(p.id)}
                check={checkDoc}
                onCheck={visitIds.includes(p.id) || hasContent(checkDoc) ? () => open({ t: 'check', id: p.id }) : undefined}
                onShare={() => open({ t: 'share', kind: 'room', id: p.id })}
                onClose={close}
              />
            );
          }
          case 'check': {
            // 物件データにある部屋は、その部屋の ID（まとめられて変わる前の ID で保存してあれば、それ）で引く。
            // データに無い部屋は、保存してあるチェックの ID をそのまま使う
            const p = data.byId.get(o.id) ?? null;
            const id = p ? checkKey(checks.docs, p) : o.id;
            const doc = checks.docs[id];
            if (!p && !doc) return null;
            const name = p ? (p.room ? `${p.name} ${p.room}` : p.name) : (doc?.name ?? '');
            return (
              <ChecklistSheet
                key={`${key}-${id}`}
                p={p}
                name={name}
                doc={doc}
                shared={checks.shared}
                onSet={(field, value) => checks.set(id, name, field, value)}
                onRemove={() => {
                  checks.remove(id);
                  setToast('内見チェックを消しました');
                  close();
                }}
                onClose={close}
              />
            );
          }
          case 'history':
            if (!sync) return null;
            return (
              <HistorySheet
                key={key}
                load={sync.history}
                current={condQuery}
                canon={canonQuery}
                onRestore={(query) => {
                  change(fromParams(new URLSearchParams(query)));
                  setToast('条件を戻しました');
                  close();
                }}
                onClose={close}
              />
            );
          case 'saved':
            return (
              <SavedSheet
                key={key}
                list={saved.list}
                shared={saved.shared}
                reload={saved.reload}
                current={condQuery}
                canon={canonQuery}
                onAdd={(name) => {
                  const entry = saved.add(name, condQuery);
                  setToast(`「${entry.name}」として保存しました`);
                }}
                onRemove={(entry) => {
                  saved.remove(entry);
                  setToast(`「${entry.name}」を削除しました`);
                }}
                onRestore={(entry) => {
                  change(fromParams(new URLSearchParams(entry.q)));
                  setToast(`「${entry.name}」の条件にしました`);
                  close();
                }}
                onClose={close}
              />
            );
          case 'share':
            return <ShareSheet key={key} {...shareInfo(o)} onToast={setToast} onClose={close} />;
        }
      })}

      {toast && (
        <div className={top ? 'toast over' : 'toast'} role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

function FilterSheet(props: {
  section?: string;
  count: number;
  canClear: boolean;
  onClear: () => void;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const { section } = props;
  useEffect(() => {
    if (section) document.getElementById(`sec-${section}`)?.scrollIntoView({ block: 'start' });
  }, [section]);

  return (
    <Sheet
      title="絞り込み"
      onClose={props.onClose}
      action={
        props.canClear && (
          <button type="button" className="link-btn" onClick={props.onClear}>
            すべて解除
          </button>
        )
      }
      footer={
        <button type="button" className="btn primary" onClick={props.onClose} disabled={props.count === 0}>
          {props.count === 0 ? '条件に合う部屋がありません' : `${props.count.toLocaleString('ja-JP')}件の部屋を見る`}
        </button>
      }
    >
      {props.children}
    </Sheet>
  );
}
