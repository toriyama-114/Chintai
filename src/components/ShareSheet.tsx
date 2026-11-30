import { canNativeShare, copyText, lineShareUrl } from '../lib/share';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

interface Props {
  heading: string;
  /** 共有メッセージの本文（URL は別） */
  text: string;
  url: string;
  onToast: (message: string) => void;
  onClose: () => void;
}

export function ShareSheet({ heading, text, url, onToast, onClose }: Props) {
  const copy = async () => {
    const ok = await copyText(url);
    onToast(ok ? 'リンクをコピーしました' : 'コピーできませんでした。URLを長押ししてコピーしてください');
  };

  const native = async () => {
    try {
      await navigator.share({ title: 'ふたりべや', text, url });
    } catch {
      // 共有をキャンセルしただけなので何もしない
    }
  };

  return (
    <Sheet title={heading} variant="bottom" onClose={onClose}>
      <p className="share-text">{text}</p>
      <input className="share-url" readOnly value={url} aria-label="共有用のURL" onFocus={(e) => e.currentTarget.select()} />
      <div className="share-actions">
        <button type="button" className="btn primary" onClick={copy}>
          <Icon name="copy" />
          リンクをコピー
        </button>
        <a className="btn line" href={lineShareUrl(text, url)} target="_blank" rel="noopener noreferrer">
          <Icon name="send" />
          LINEで送る
        </a>
        {canNativeShare && (
          <button type="button" className="btn ghost" onClick={native}>
            <Icon name="share" />
            ほかのアプリで共有
          </button>
        )}
      </div>
      <p className="hint center">登録は不要です。リンクを開くと、相手にも同じ画面が表示されます。</p>
    </Sheet>
  );
}
