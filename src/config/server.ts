const CLOUD_HOST = '123.56.173.230';
const CLOUD_ORIGIN = `http://${CLOUD_HOST}`;
const DEV_PREFIX = '/life-api-test';
export const DEFAULT_API_BASE_URL = CLOUD_ORIGIN + DEV_PREFIX;
export const PROD_API_BASE_URL = CLOUD_ORIGIN;

interface ApiEnvironment {
  VITE_API_BASE_URL?: string;
  VITE_PROD_API_BASE_URL?: string;
}

// Match the native app identity. Vite's default "production" mode still ships Life Dev.
export function resolveAppServer(mode: string, env: ApiEnvironment, development = false) {
  const prod = mode === 'prod';
  const key = prod ? 'VITE_PROD_API_BASE_URL' : 'VITE_API_BASE_URL';
  const fallback = prod ? PROD_API_BASE_URL : DEFAULT_API_BASE_URL;
  const config = resolveServerConfig(env[key]?.trim() || fallback, development);
  const url = new URL(config.serverUrl);
  // The API client appends /life. A bare cloud origin in an old DEV .env would reach PROD.
  const prefix = url.pathname.replace(/\/+$/, '').replace(/\/life$/, '');
  if (url.hostname === CLOUD_HOST && prefix !== (prod ? '' : DEV_PREFIX)) {
    throw new Error(`${key} 的路径与 ${prod ? 'PROD' : 'DEV'} 不匹配，请移除覆盖或使用 ${fallback}。`);
  }
  return config;
}

// Keep the temporary IP deployment usable without allowing arbitrary HTTP
// servers in release builds. API validation still rejects credentials/queries.
export function resolveServerConfig(value?: string, development = false) {
  const serverUrl = value?.trim() || DEFAULT_API_BASE_URL;
  let allowHttp = false;
  try {
    const url = new URL(serverUrl);
    const plainAddress = !url.username && !url.password && !url.search && !url.hash;
    const cloudAddress = url.origin === CLOUD_ORIGIN;
    const developmentAddress = development && ['localhost', '127.0.0.1', '[::1]', '10.0.2.2'].includes(url.hostname);
    allowHttp = url.protocol === 'http:' && plainAddress && (cloudAddress || developmentAddress);
  } catch { /* The API client reports malformed configuration when used. */ }
  return { serverUrl, allowHttp };
}
