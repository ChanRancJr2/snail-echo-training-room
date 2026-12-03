import { fileURLToPath } from 'node:url';
import tailwind from '@tailwindcss/vite';
import { defineConfig } from 'vite';

const resolve = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const target = process.env.ECHO_DEV_API_TARGET ?? 'http://127.0.0.1:3001';

export default defineConfig({
  root: resolve('.'),
  base: '/studio/',
  publicDir: false,
  define: { 'import.meta.env.VITE_ECHO_TARGET': JSON.stringify('java') },
  oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
  plugins: [tailwind()],
  server: {
    host: '127.0.0.1',
    port: 3184,
    proxy: { '/api': target, '/health': target, '/practice-audio': target },
  },
  build: { outDir: '../../dist/studio', emptyOutDir: true },
});
