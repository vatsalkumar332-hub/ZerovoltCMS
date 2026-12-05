import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In production the CMS is served under /cms by the backend; in dev it runs at the root.
export default defineConfig(({ command }) => ({
  plugins: [react()],
  base: command === 'build' ? '/cms/' : '/',
  server: {
    port: 5174,
    proxy: {
      '/api': 'http://localhost:4000',
    },
  },
}));
