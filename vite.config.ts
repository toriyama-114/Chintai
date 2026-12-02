import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { suumoApi } from './scripts/suumo/api-plugin.mjs';
import { reviewApi } from './scripts/review-api.mjs';

// base を相対パスにして、GitHub Pages などサブパス配下でもそのまま動くようにする。
// suumoApi はローカルで起動したとき（dev / preview）だけ働く、物件詳細の取得用 API。
export default defineConfig({
  base: './',
  // テストでは、決定的に作ったテスト用の物件データを使う（src/data/sample.ts）
  test: { setupFiles: ['./src/test-setup.ts'] },
  plugins: [react(), suumoApi(), reviewApi()],
  server: {
    port: 5173,
    strictPort: true,
    // 鍵や取得設定を、開発サーバー経由で読み出せないようにする（--lan で他の端末に開放したときのため）
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', 'data.key', 'remote-link.txt', 'fetch.config.json', '**/.room-reviews/**'] },
  },
});
