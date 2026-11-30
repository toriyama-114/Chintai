import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { suumoApi } from './scripts/suumo/api-plugin.mjs';

// base を相対パスにして、GitHub Pages などサブパス配下でもそのまま動くようにする。
// suumoApi はローカルで起動したとき（dev / preview）だけ働く、物件詳細の取得用 API。
export default defineConfig({
  base: './',
  plugins: [react(), suumoApi()],
  server: { port: 5173, strictPort: true },
});
