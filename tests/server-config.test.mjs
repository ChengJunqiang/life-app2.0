import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './load-ts.mjs';

const { resolveAppServer, resolveServerConfig } = await loadTs('../src/config/server.ts');
const { createLifeApi } = await loadTs('../src/services/api.ts');
const prod = 'http://123.56.173.230';
const dev = prod + '/life-api-test';

test('only prod uses the PROD default, including when overrides are blank', () => {
  for (const mode of ['production', 'development', 'dev', 'prod']) {
    for (const value of [undefined, '', '   ']) {
      const config = resolveAppServer(mode, { VITE_API_BASE_URL: value, VITE_PROD_API_BASE_URL: value });
      assert.deepEqual(config, { serverUrl: mode === 'prod' ? prod : dev, allowHttp: true });
      assert.doesNotThrow(() => createLifeApi(config));
    }
  }
  assert.equal(resolveServerConfig().serverUrl, dev);
});

test('each mode reads only its own override and rejects the other cloud route', () => {
  const env = { VITE_API_BASE_URL: 'https://dev.example.test/gateway', VITE_PROD_API_BASE_URL: 'https://prod.example.test' };
  assert.equal(resolveAppServer('production', env).serverUrl, env.VITE_API_BASE_URL);
  assert.equal(resolveAppServer('prod', env).serverUrl, env.VITE_PROD_API_BASE_URL);
  assert.equal(resolveAppServer('prod', { VITE_API_BASE_URL: dev }).serverUrl, prod);
  assert.equal(resolveAppServer('dev', { VITE_PROD_API_BASE_URL: prod }).serverUrl, dev);
  for (const suffix of ['', '/', '/life', '/life/']) {
    assert.throws(() => resolveAppServer('production', { VITE_API_BASE_URL: prod + suffix }), /VITE_API_BASE_URL/);
    assert.throws(() => resolveAppServer('prod', { VITE_PROD_API_BASE_URL: dev + suffix }), /VITE_PROD_API_BASE_URL/);
  }
  assert.throws(() => resolveAppServer('dev', { VITE_API_BASE_URL: dev + '/..' }), /VITE_API_BASE_URL/);
});

test('captcha, login, session checks and ledger requests stay on the selected route', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    calls.push(url.origin + url.pathname);
    if (url.pathname.endsWith('/captcha')) return Response.json({ status: 200, data: { captchaRequired: false } });
    if (url.pathname.endsWith('/login')) return Response.json({ status: 200, data: true, message: 'test-session' });
    if (url.pathname.endsWith('/info')) return Response.json({ status: 200, data: { id: 7, account: 'test' } });
    return Response.json({ status: 200, data: [], count: 0, sum: 0 });
  });
  for (const [mode, base] of [['production', dev], ['prod', prod]]) {
    calls.length = 0;
    const client = createLifeApi(resolveAppServer(mode, {}));
    await client.getLoginCaptcha('test');
    const session = await client.login('test', 'fixture');
    assert.equal(session.serverUrl, base);
    const api = createLifeApi({ ...resolveServerConfig(session.serverUrl), token: session.token });
    await api.getCurrentUser();
    await api.listItems({ page: 1, limit: 10, type: 0, createId: session.user.id });
    assert.deepEqual(calls, [
      base + '/life/auth/captcha', base + '/life/auth/login', base + '/life/auth/info',
      base + '/life/auth/info', base + '/life/items/query',
    ]);
  }
});

test('HTTPS build overrides are supported without permitting arbitrary release HTTP destinations', () => {
  assert.deepEqual(resolveServerConfig(' https://api.example.test/gateway '), {
    serverUrl: 'https://api.example.test/gateway', allowHttp: false,
  });
  for (const value of ['http://example.test', 'http://123.56.173.230:3000', 'http://123.56.173.230.example.test', 'http://127.0.0.1:3002']) {
    assert.throws(() => createLifeApi(resolveServerConfig(value)), /HTTPS/);
  }
});

test('only local development HTTP overrides are enabled in development mode', () => {
  for (const value of ['http://localhost:3002', 'http://127.0.0.1:3002', 'http://[::1]:3002', 'http://10.0.2.2:3002']) {
    assert.doesNotThrow(() => createLifeApi(resolveServerConfig(value, true)));
  }
  assert.throws(() => createLifeApi(resolveServerConfig('http://external.example.test', true)), /HTTPS/);
});

test('cloud configuration never allows embedded credentials, queries or fragments', () => {
  for (const value of ['http://user:password@123.56.173.230', 'http://123.56.173.230?token=private', 'http://123.56.173.230#private']) {
    assert.equal(resolveServerConfig(value).allowHttp, false);
    assert.throws(() => createLifeApi(resolveServerConfig(value)));
  }
});
