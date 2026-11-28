/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { csp } from './csp';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // unit tests only: e2e/ is the Playwright smoke test (npm run test:e2e)
  test: { exclude: ['e2e/**', 'node_modules/**'] },
  // the production CSP, so the e2e smoke test (which runs the preview) catches anything it would block
  preview: {
    headers: { 'Content-Security-Policy': csp(process.env.VITE_API_URL ?? '').replace('; upgrade-insecure-requests', '') },
  },
  server: {
    port: 5173,
    // Same-origin in dev so the httpOnly admin cookies just work. SPA routes never start with /admin.
    proxy: { '/admin': process.env.API_PROXY ?? 'http://localhost:3000' },
  },
});
