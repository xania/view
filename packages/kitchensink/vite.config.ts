import { defineConfig } from 'vite';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@xania/web': path.resolve(import.meta.dirname, '../web/lib/index.ts'),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    sourcemap: true,
    rollupOptions: {
      input: {
        main: path.resolve(import.meta.dirname, 'index.html'),
        dom: path.resolve(import.meta.dirname, 'dom.html'),
      },
    },
  },
  css: {
    postcss: {
      plugins: [],
    },
  },
});
