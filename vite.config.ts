import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { csp } from './server/browser-policy.mjs';

export default defineConfig({
  plugins: [react()],
  base: './',
  clearScreen: false,
  worker: { format: 'es' },
  server: { port: 1420, strictPort: true },
  preview: { port: 1421, strictPort: true, headers: { 'Content-Security-Policy': csp } },
  build: { target: 'es2022', manifest: true, rolldownOptions: { input: { portal: 'portal.html', transfer: 'transfer.html' } } },
});
