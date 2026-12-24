import { defineConfig } from 'vite';

export default defineConfig({
  // Relative URLs let the built game run from any folder or static host.
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
});
