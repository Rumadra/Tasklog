import { defineConfig } from 'vite';
import { voidPlugin } from 'void';

const persistTo = process.env.TASKLOG_PERSIST_TO;

export default defineConfig({
  plugins: [voidPlugin(persistTo ? { persistTo } : {})],
  build: {
    target: 'es2022',
  },
  server: {
    port: Number(process.env.PORT) || 8787,
    strictPort: true,
  },
});
