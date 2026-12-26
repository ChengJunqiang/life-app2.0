import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfigFromFile } from 'vite';
import { nativeApp } from '../scripts/native-app.cjs';

const dev = { appId: 'com.life.mobile.dev', appName: 'Life Dev' };
const prod = { appId: 'com.life.mobile', appName: 'Life' };

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'life-app-name-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'dist'));
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  return {
    root,
    bundle(mode, head = '') {
      writeFileSync(join(root, 'dist/index.html'), html.replace('%MODE%', mode).replace('<head>', '<head>' + head));
    },
  };
}

test('the copied Vite mode selects a distinct install ID and launcher name', t => {
  const { root, bundle } = fixture(t);
  assert.deepEqual(nativeApp(root, {}), dev);
  assert.deepEqual(nativeApp(root, { LIFE_APP_ENV: 'prod' }), prod);
  for (const mode of ['dev', 'prod', 'production', 'development']) {
    bundle(mode);
    const expected = mode === 'prod' ? prod : dev;
    assert.deepEqual(nativeApp(root, {}), expected);
    assert.deepEqual(nativeApp(root, { LIFE_APP_ENV: mode === 'prod' ? 'dev' : 'prod' }), expected);
  }
});

test('live reload uses the verified server even if dist is from the other environment', t => {
  const { root, bundle } = fixture(t);
  bundle('prod');
  assert.deepEqual(nativeApp(root, { LIFE_LIVE_MODE: 'development' }), dev);
  bundle('dev');
  assert.deepEqual(nativeApp(root, { LIFE_LIVE_MODE: 'prod' }), prod);
});

test('mixed content requires the exact cloud API policy for the copied environment', t => {
  const { root, bundle } = fixture(t);
  const policy = api => `<meta http-equiv="Content-Security-Policy" content="connect-src &#39;self&#39; ${api}">`;
  const host = 'http://123.56.173.230';
  for (const [mode, identity, path] of [['prod', prod, '/life/'], ['production', dev, '/life-api-test/life/']]) {
    bundle(mode, policy(host + path));
    assert.deepEqual(nativeApp(root, {}), { ...identity, android: { allowMixedContent: true } });
    assert.deepEqual(nativeApp(root, { LIFE_LIVE_MODE: 'development' }), dev);
    bundle(mode, policy(host + path).replace('http-equiv', 'name'));
    assert.deepEqual(nativeApp(root, {}), identity);
    for (const url of ['http://example.test' + path, 'https://api.example.test' + path,
      host + (mode === 'prod' ? '/life-api-test/life/' : '/life/'), host + path + ' http://other.test']) {
      bundle(mode, policy(url));
      assert.deepEqual(nativeApp(root, {}), identity);
    }
  }
});

test('Vite limits packaged HTTP requests to the selected API and leaves HTTPS and preview alone', async t => {
  const saved = process.env.LIFE_APP_ENV;
  t.after(() => {
    if (saved === undefined) delete process.env.LIFE_APP_ENV;
    else process.env.LIFE_APP_ENV = saved;
  });
  delete process.env.LIFE_APP_ENV;
  const file = fileURLToPath(new URL('../vite.config.ts', import.meta.url));
  for (const mode of ['production', 'prod']) {
    const prodMode = mode === 'prod';
    const key = prodMode ? 'VITE_PROD_API_BASE_URL' : 'VITE_API_BASE_URL';
    const api = prodMode ? 'http://123.56.173.230/life/' : 'http://123.56.173.230/life-api-test/life/';
    for (const https of [false, true]) {
      // Invoke the config and HTML hooks in memory, without compiling the app.
      const { config } = await loadConfigFromFile({ mode, command: 'serve' }, file);
      const plugin = config.plugins.find(p => p.name === 'life-api-environment');
      assert.equal(plugin.apply({}, { isPreview: true }), false);
      const env = https ? { [key]: 'https://gateway.example.test' } : {};
      plugin.configResolved({ mode, env, command: 'build' });
      const tags = plugin.transformIndexHtml();
      if (https) assert.equal(tags, undefined);
      else assert.deepEqual(tags[0].attrs, {
        'http-equiv': 'Content-Security-Policy', content: `connect-src 'self' ${api}`,
      });
    }
  }
});

test('the iOS copy hook switches bundle identifier and display name together', t => {
  const { root, bundle } = fixture(t);
  mkdirSync(join(root, 'ios/App'), { recursive: true });
  const hook = fileURLToPath(new URL('../scripts/native-app.cjs', import.meta.url));
  for (const mode of ['dev', 'prod', 'dev']) {
    bundle(mode);
    execFileSync(process.execPath, [hook], { env: {
      ...process.env, CAPACITOR_ROOT_DIR: root, CAPACITOR_PLATFORM_NAME: 'ios',
      CAPACITOR_CONFIG: JSON.stringify(nativeApp(root, {})),
    } });
    const config = readFileSync(join(root, 'ios/App/NativeApp.generated.xcconfig'), 'utf8');
    const expected = mode === 'prod' ? prod : dev;
    assert.equal(config, `LIFE_DISPLAY_NAME = ${expected.appName}\nLIFE_BUNDLE_ID = ${expected.appId}\n`);
  }
});
