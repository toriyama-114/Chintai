import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { loadDataset } from './data/dataset';
import { watchKeyLinks } from './data/remote';
import './styles.css';

watchKeyLinks();

// 実データ（あれば）を読み込んでから描画する。URL の条件はデータに照らして検証するため。
loadDataset().then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
