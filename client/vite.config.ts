import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Built into public/app/: the Node server (and Netlify) serve it as plain files, at /app/.
export default defineConfig({
  base: '/app/',
  plugins: [react()],
  publicDir: false,
  build: { outDir: '../public/app', emptyOutDir: true, target: 'es2020', assetsInlineLimit: 0 },
  // npm run dev: the API, pictures, fonts and map library come from the Node server.
  server: {
    proxy: Object.fromEntries(['/api', '/img', '/fonts', '/vendor', '/favicon.svg'].map((p) => [p, process.env.SIKA_API || 'http://localhost:3000'])),
  },
});
