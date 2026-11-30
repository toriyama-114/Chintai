import type { RemoteStatus } from '../data/dataset';

const MESSAGES: Record<Exclude<RemoteStatus, 'ok'>, { title: string; body: string; retry: boolean }> = {
  none: {
    title: '鍵付きのリンクから開いてください',
    body: 'このページは、鍵付きのリンクを受け取った人だけが物件を見られます。受け取ったリンクをもう一度開いてください。',
    retry: false,
  },
  'bad-key': {
    title: '鍵が合いません',
    body: 'リンクが古いか、途中で切れている可能性があります。最新の鍵付きリンクから開き直してください。',
    retry: false,
  },
  'no-data': {
    title: '物件データを読み込めませんでした',
    body: '通信状況を確認して、もう一度読み込んでください。',
    retry: true,
  },
};

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** 物件データが無いときの画面。物件の代わりに、どうすれば見られるかだけを伝える。 */
export function NoData({ status }: { status: RemoteStatus }) {
  const m = MESSAGES[status === 'ok' ? 'no-data' : status];
  return (
    <div className="app">
      <header className="top">
        <div className="top-inner">
          <span className="logo">
            <span className="logo-mark" aria-hidden="true">
              <i className="a" />
              <i className="b" />
            </span>
            ふたりべや
            <small>同棲の部屋さがし</small>
          </span>
        </div>
      </header>
      <main className="no-data">
        <div className="empty">
          <h1>{m.title}</h1>
          <p>{m.body}</p>
          {status === 'none' && LOCAL_HOSTS.includes(location.hostname) && (
            <p className="hint">自分の PC で動かしている場合は、npm run fetch で物件データを取得してください。</p>
          )}
          {m.retry && (
            <button type="button" className="btn primary small" onClick={() => location.reload()}>
              もう一度読み込む
            </button>
          )}
        </div>
      </main>
    </div>
  );
}
