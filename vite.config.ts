import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base を相対パスにして、GitHub Pages などサブパス配下でもそのまま動くようにする
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { port: 5173, strictPort: true },
});
