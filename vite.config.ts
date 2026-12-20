import { defineConfig } from 'vite';

// Relative paths so the built folder works from any address (a static host, a subfolder, a file share)
export default defineConfig({
  base: './',
  build: { outDir: 'dist', target: 'es2022', chunkSizeWarningLimit: 2000 },
  worker: { format: 'es' },
});
