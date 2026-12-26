import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import { resolveAppServer } from './src/config/server';
import { normalizeServerUrl } from './src/services/api';

function apiEnvironment(): Plugin {
  let cloudApi: string | undefined;
  return {
    name: 'life-api-environment',
    apply(_config, { isPreview }) {
      return !isPreview;
    },
    configResolved({ mode, env, command }) {
      const target = process.env.LIFE_APP_ENV;
      if (target && target !== (mode === 'prod' ? 'prod' : 'dev')) {
        throw new Error('LIFE_APP_ENV 必须为 dev 或 prod，且与 Vite 模式一致。');
      }
      const { serverUrl, allowHttp } = resolveAppServer(mode, env, command === 'serve');
      const base = normalizeServerUrl(serverUrl, allowHttp);
      // Only the pinned cloud host is allowed over HTTP in packaged assets.
      if (command === 'build' && allowHttp) cloudApi = base + '/life/';
    },
    transformIndexHtml() {
      if (!cloudApi) return;
      return [{
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: `connect-src 'self' ${cloudApi}` },
        injectTo: 'head-prepend',
      }];
    },
  };
}

export default defineConfig({
  mode: process.env.LIFE_APP_ENV === 'prod' ? 'prod' : undefined,
  plugins: [vue(), apiEnvironment()],
  server: {
    port: 5174,
  },
});
