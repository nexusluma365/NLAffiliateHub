/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    target: 'es2020',
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        // Stable vendor chunks cache well across deploys.
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          supabase: ['@supabase/supabase-js'],
          zod: ['zod'],
        },
      },
    },
  },
  server: {
    // `netlify dev` proxies /api/* to functions; plain `vite` users can point here.
    // `npm run dev:demo` sets API_PROXY_TARGET to the local demo backend.
    proxy: { '/api': { target: process.env.API_PROXY_TARGET ?? 'http://localhost:8888', changeOrigin: true } },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
