import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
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
    bundle(mode) {
      writeFileSync(join(root, 'dist/index.html'), html.replace('%MODE%', mode));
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
