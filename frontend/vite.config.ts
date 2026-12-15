import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(() => {
  const isStandalonePwa = process.env.VITE_STANDALONE_PWA === 'true';
  return {
    plugins: [react()],
    base: isStandalonePwa ? './' : '/',
    define: {
      'import.meta.env.VITE_STANDALONE_PWA': JSON.stringify(isStandalonePwa ? 'true' : 'false'),
    },
    build: {
      outDir: isStandalonePwa ? '../docs' : 'dist',
      emptyOutDir: true,
      chunkSizeWarningLimit: 1000,
    },
    server: {
      port: 5173,
      proxy: {
        '/api': 'http://127.0.0.1:8000',
      },
    },
  };
});
