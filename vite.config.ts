import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  mode: process.env.LIFE_APP_ENV === 'prod' ? 'prod' : undefined,
  plugins: [
    vue(),
    {
      name: 'life-prod-api',
      apply(_config, { mode, isPreview }) {
        return mode === 'prod' && !isPreview;
      },
      configResolved({ env }) {
        if (!env.VITE_PROD_API_BASE_URL?.trim()) {
          throw new Error('Set VITE_PROD_API_BASE_URL in .env.prod.local or the shell for the PROD App.');
        }
      },
    },
  ],
  server: {
    port: 5174,
  },
});
