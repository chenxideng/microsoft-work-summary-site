import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  base: './',
  plugins: [react()],
  server: { proxy: { '/api': 'http://127.0.0.1:8096' } },
  // Recreated generic scaffold: never overwrite the hash-verified live dist.
  build: { outDir: 'out/frontend-check', sourcemap: false, rollupOptions: { input: {
    demo: fileURLToPath(new URL('./index.html', import.meta.url)),
    live: fileURLToPath(new URL('./live/index.html', import.meta.url)),
    login: fileURLToPath(new URL('./login/index.html', import.meta.url))
  } } }
});
