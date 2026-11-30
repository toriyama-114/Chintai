import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { NoData } from './components/NoData';
import { loadDataset, remoteStatus } from './data/dataset';
import { storedKey, watchKeyLinks } from './data/remote';
import { initBoard } from './lib/board';
import './styles.css';

watchKeyLinks();

// 物件データと共有ボードを読み込んでから描画する。
// URL の条件はデータに照らして検証し、条件なしで開いたときは共有ボードの条件を使うため。
// 物件データが無いとき（鍵付きリンクから開いていない・鍵が合わない など）は、物件の代わりに案内だけを出す。
loadDataset()
  .then(async (data) => {
    const hasData = data.properties.length > 0;
    if (hasData) await initBoard(storedKey());
    createRoot(document.getElementById('root')!).render(<StrictMode>{hasData ? <App /> : <NoData status={remoteStatus()} />}</StrictMode>);
  });
