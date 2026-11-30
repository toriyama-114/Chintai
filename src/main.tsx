import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { loadDataset } from './data/dataset';
import { storedKey, watchKeyLinks } from './data/remote';
import { initBoard } from './lib/board';
import './styles.css';

watchKeyLinks();

// 物件データ（あれば実データ）と共有ボードを読み込んでから描画する。
// URL の条件はデータに照らして検証し、条件なしで開いたときは共有ボードの条件を使うため。
loadDataset()
  .then(() => initBoard(storedKey()))
  .then(() => {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  });
