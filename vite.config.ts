import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': {
        target: 'https://transport-by.app',
        changeOrigin: true,
        secure: true,
        headers: {
          Origin: 'https://transport-by.app',
          Referer: 'https://transport-by.app/maps',
        },
      },
    },
  },
  build: {
    target: 'es2020',
    sourcemap: false,
  },
});
