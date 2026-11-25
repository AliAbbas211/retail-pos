import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const pkg = (name: string) => fileURLToPath(new URL(`../../packages/${name}/src/index.ts`, import.meta.url));

export default defineConfig({
  base: process.env.VITE_BASE_PATH ?? '/',
  plugins: [react()],
  resolve: {
    alias: {
      '@retail-pos/core': pkg('core'),
      '@retail-pos/sync-client': pkg('sync-client'),
      '@retail-pos/pos-kit': pkg('pos-kit'),
    },
  },
  server: {
    port: 5173,
  },
});
