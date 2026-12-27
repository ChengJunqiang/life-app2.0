import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadTs } from './load-ts.mjs';

const { biometricState, createBiometricController } = await loadTs('../src/services/biometrics.ts');
const serverUrl = 'https://life.example.test';
const scope = 'dev:' + serverUrl;
const token = 'a'.repeat(64);
const user = { id: 7, account: 'alice', name: 'Alice', menuPermissions: ['item'] };
const biometricEnrollment = 'b'.repeat(64);
const session = { serverUrl, user, token, biometricEnrollment };
const renewed = { serverUrl, user, token: 'c'.repeat(64) };
const challenge = 'd'.repeat(64);
const publicKey = 'test public key';
const signature = 'test signature';

function harness(t, saved = true) {
  const storage = new Map();
  const original = globalThis.window;
  globalThis.window = { localStorage: {
    getItem: key => storage.get(key) ?? null,
    removeItem: key => storage.delete(key),
    setItem: (key, value) => storage.set(key, value),
  } };
  t.after(() => {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  });
  const events = [];
  const vault = {
    async status() { return { available: true, kind: 'face', saved }; },
    async save(options) { events.push(['save', options]); return { publicKey }; },
    async read(options) { events.push(['read', options]); return { userId: '7', publicKey, signature }; },
    async remove(options) { events.push(['remove', options]); },
  };
  const state = biometricState();
  const h = { current: null, state, events, storage, vault };
  const deps = {
    vault, scope, serverUrl, current: () => h.current,
    auth: {
      async registerBiometric(...args) { events.push(['register', ...args]); },
      async removeBiometric(value) { events.push(['unlink', value]); },
      async biometricChallenge() { events.push(['challenge']); return challenge; },
      async loginBiometric(...args) { events.push(['login', ...args]); return renewed; },
    },
    async logout(value) { events.push(['logout', value]); },
    restored(next) { events.push(['restored', next]); h.current = next; },
    signedOut(message) { events.push(['signedOut', message]); h.current = null; },
  };
  return Object.assign(h, { deps, controller: createBiometricController(state, deps) });
}

test('password login needs explicit consent and stores only the consent boolean in web storage', async t => {
  const h = harness(t, false);
  await h.controller.initialize();
  h.current = session;
  await h.controller.passwordLogin(session, true);
  assert.equal(h.state.offer, true);
  assert.equal(h.state.saved, false);
  assert.equal(h.state.label, 'Face ID');
  assert.ok(!h.events.some(e => e[0] === 'save'));
  await h.controller.setEnabled(true);
  assert.deepEqual(h.events.slice(-2), [
    ['save', { scope, userId: '7' }], ['register', token, biometricEnrollment, publicKey],
  ]);
  assert.equal(h.state.saved, true);
  assert.equal(h.state.offer, false);
  assert.deepEqual([...h.storage.values()], ['true']);
  await h.controller.setEnabled(false);
  assert.deepEqual(h.events.slice(-2), [['remove', { scope }], ['unlink', token]]);
  assert.equal(h.state.saved, false);
  await h.controller.passwordLogin(session, true);
  assert.equal(h.state.offer, false);
  assert.equal(h.events.filter(e => e[0] === 'save').length, 1);
});

test('decline is per account, no automatic enrollment without finance permission', async t => {
  const h = harness(t, false);
  await h.controller.initialize();
  h.current = session;
  await h.controller.passwordLogin(session, true);
  h.controller.decline();
  await h.controller.passwordLogin(session, true);
  assert.equal(h.state.offer, false);
  h.current = { ...session, user: { ...user, id: 8 } };
  await h.controller.passwordLogin(h.current, false);
  assert.equal(h.state.offer, false);
  await h.controller.passwordLogin(h.current, true);
  assert.equal(h.state.offer, true);
});

test('cold start authenticates with the vault then fetches current permissions', async t => {
  const h = harness(t);
  await h.controller.initialize();
  assert.deepEqual(h.events, [
    ['challenge'], ['read', { scope, challenge }], ['login', challenge, publicKey, signature], ['restored', renewed],
  ]);
  assert.equal(h.state.busy, false);
  assert.equal(h.state.offer, false);
  assert.equal(h.storage.size, 0);
});

test('foreground threshold, cancellation and offline verification keep the lock until verified', async t => {
  const h = harness(t);
  await h.controller.initialize();
  assert.equal(h.controller.lockIfNeeded(299999), false);
  assert.equal(h.state.locked, false);
  assert.equal(h.controller.lockIfNeeded(300000), true);
  assert.equal(h.state.locked, true);
  const { read } = h.vault;
  h.vault.read = async () => { throw { code: 'CANCELLED' }; };
  await h.controller.restore();
  assert.match(h.state.notice, /取消/);
  assert.equal(h.state.locked, true);
  h.vault.read = read;
  const { loginBiometric } = h.deps.auth;
  for (const status of [0, 400, 401, 403, 429, 503]) {
    h.deps.auth.loginBiometric = async () => { throw { status }; };
    await h.controller.restore();
    assert.equal(h.state.saved, true);
    assert.equal(h.state.locked, true);
    assert.ok(!h.events.some(e => e[0] === 'remove'));
  }
  h.deps.auth.loginBiometric = loginBiometric;
  await h.controller.restore();
  assert.equal(h.state.locked, false);
  assert.equal(h.state.notice, '');
});

for (const reason of ['revoked device', 'account mismatch', 'changed biometrics', 'legacy token']) {
  test(reason + ' invalidates the saved session and falls back to password', async t => {
    const h = harness(t);
    if (reason === 'revoked device') h.deps.auth.loginBiometric = async () => { throw { status: 401, code: 'BIOMETRIC_REVOKED' }; };
    if (reason === 'account mismatch') h.deps.auth.loginBiometric = async () => ({ ...renewed, user: { ...user, id: 11 } });
    if (reason === 'changed biometrics') h.vault.read = async () => { throw { code: 'INVALIDATED' }; };
    if (reason === 'legacy token') h.vault.read = async () => ({ token: 'bad', userId: '7' });
    await h.controller.initialize();
    assert.equal(h.current, null);
    assert.equal(h.state.saved, false);
    assert.equal(h.state.busy, false);
    assert.equal(h.events.at(-2)[0], 'signedOut');
    assert.deepEqual(h.events.at(-1), ['remove', { scope }]);
    assert.ok(!h.events.some(e => e[0] === 'restored'));
  });
}

test('logout invalidates in-flight verification and duplicate attempts are ignored', async t => {
  const h = harness(t);
  let complete, started;
  const pending = new Promise(resolve => { started = resolve; });
  h.deps.auth.loginBiometric = () => new Promise(resolve => { complete = resolve; started(); });
  const first = h.controller.initialize();
  await pending;
  await h.controller.restore();
  await h.controller.forget();
  complete(renewed);
  await first;
  assert.equal(h.current, null);
  assert.equal(h.state.saved, false);
  assert.deepEqual(h.events, [['challenge'], ['read', { scope, challenge }], ['remove', { scope }], ['logout', renewed.token]]);
});

test('an interrupted enrollment cannot re-enable quick login after logout', async t => {
  const h = harness(t, false);
  await h.controller.initialize();
  h.current = session;
  let complete, started;
  const pending = new Promise(resolve => { started = resolve; });
  h.vault.save = () => new Promise(resolve => { complete = resolve; started(); });
  const save = h.controller.setEnabled(true);
  await pending;
  h.current = null;
  await h.controller.forget();
  complete({ publicKey });
  await save;
  assert.equal(h.state.saved, false);
  assert.equal(h.storage.size, 0);
});

test('face unlock alone cannot enable login, enrollment on return still needs a tap', async t => {
  const h = harness(t, false);
  const { status } = h.vault;
  h.vault.status = async () => ({ available: false, saved: false, kind: 'biometric', reason: 'WEAK_ONLY' });
  await h.controller.initialize();
  h.current = session;
  await h.controller.passwordLogin(session, true);
  assert.equal(h.state.offer, false);
  await h.controller.setEnabled(true);
  assert.match(h.state.notice, /人脸.*指纹/);
  assert.equal(h.state.saved, false);
  assert.equal(h.storage.size, 0);
  h.vault.status = status;
  await h.controller.refreshAvailability();
  assert.equal(h.state.available, true);
  assert.equal(h.state.saved, false);
  assert.equal(h.state.notice, '');
  assert.deepEqual(h.events, [['remove', { scope }]]);
  await h.controller.setEnabled(true);
  assert.equal(h.events.at(-1)[0], 'register');
  assert.equal(h.state.saved, true);
});

test('tap retries failed or stale status and lets Android prompt when preflight is inconclusive', async t => {
  const h = harness(t, false);
  h.current = session;
  h.vault.status = async () => { throw Error('unavailable'); };
  await h.controller.setEnabled(true);
  assert.match(h.state.notice, /重试/);
  assert.equal(h.state.busy, false);
  assert.deepEqual(h.events, []);
  h.vault.status = async () => ({ available: true, saved: false, kind: 'biometric', reason: 'UNKNOWN' });
  await h.controller.setEnabled(true);
  assert.equal(h.state.saved, true);
  assert.equal(h.state.notice, '');
  assert.equal(h.events.at(-1)[0], 'register');
});

test('recheck before enabling catches a removed enrollment, even if initially available', async t => {
  const h = harness(t, false);
  await h.controller.initialize();
  h.current = session;
  h.vault.status = async () => ({ available: false, saved: false, kind: 'biometric', reason: 'NOT_ENROLLED' });
  await h.controller.setEnabled(true);
  assert.equal(h.state.available, false);
  assert.equal(h.state.saved, false);
  assert.match(h.state.notice, /未检测到/);
  assert.deepEqual(h.events, []);
});

test('passive status preserves saved credentials and removal still works without hardware', async t => {
  const h = harness(t);
  await h.controller.initialize();
  h.events.length = 0;
  h.vault.status = async () => ({ available: false, saved: false, kind: 'biometric', reason: 'HW_UNAVAILABLE' });
  await h.controller.refreshAvailability();
  assert.equal(h.state.saved, true);
  assert.equal(h.state.available, false);
  assert.deepEqual(h.events, []);
  await h.controller.setEnabled(false);
  assert.equal(h.state.saved, false);
  assert.deepEqual(h.events, [['remove', { scope }], ['unlink', renewed.token]]);
});

test('foreground status replaces obsolete enrollment guidance and ignores late results when locked', async t => {
  const h = harness(t, false);
  h.current = session;
  const { status } = h.vault;
  h.vault.status = async () => ({ available: false, saved: false, kind: 'biometric', reason: 'WEAK_ONLY' });
  await h.controller.setEnabled(true);
  assert.match(h.state.notice, /指纹/);
  h.vault.status = async () => ({ available: false, saved: false, kind: 'biometric', reason: 'HW_UNAVAILABLE' });
  await h.controller.refreshAvailability();
  assert.equal(h.state.reason, 'HW_UNAVAILABLE');
  assert.equal(h.state.notice, '');
  h.vault.status = status;
  await h.controller.setEnabled(true);
  let complete;
  h.vault.status = () => new Promise(resolve => { complete = resolve; });
  const pending = h.controller.refreshAvailability();
  assert.equal(h.controller.lockIfNeeded(300000), true);
  complete({ available: false, saved: false, kind: 'biometric' });
  await pending;
  assert.equal(h.state.locked, true);
  assert.equal(h.state.saved, true);
  assert.equal(h.state.available, true);
  assert.deepEqual(h.events.map(([event]) => event), ['save', 'register']);
});

test('logout during the status check prevents saving the former session', async t => {
  const h = harness(t, false);
  h.current = session;
  let complete;
  h.vault.status = () => new Promise(resolve => { complete = resolve; });
  const save = h.controller.setEnabled(true);
  h.current = null;
  await h.controller.forget();
  complete({ available: true, saved: false, kind: 'biometric' });
  await save;
  assert.deepEqual(h.events, [['remove', { scope }]]);
  assert.equal(h.state.saved, false);
  assert.equal(h.storage.size, 0);
});

test('failed removal in settings does not indicate that the credential was deleted', async t => {
  const h = harness(t);
  await h.controller.initialize();
  h.vault.remove = async () => { throw new Error('unavailable'); };
  await h.controller.setEnabled(false);
  assert.equal(h.state.saved, true);
  assert.match(h.state.notice, /未能确认/);
});

test('interrupted logout retries deletion before any cold start read', async t => {
  const h = harness(t);
  const { remove } = h.vault;
  h.vault.remove = async () => { throw new Error('unavailable'); };
  await h.controller.forget();
  assert.match(h.state.notice, /未能确认/);
  h.vault.remove = remove;
  const state = biometricState();
  await createBiometricController(state, h.deps).initialize();
  assert.deepEqual(h.events, [['remove', { scope }]]);
  assert.equal(h.storage.size, 0);
  assert.equal(state.saved, false);
});

test('a day-old session can be replaced without another password or local enrollment', async t => {
  const h = harness(t);
  h.current = session;
  h.state.saved = true;
  assert.equal(h.controller.lockIfNeeded(24 * 60 * 60 * 1000), true);
  await h.controller.restore();
  assert.equal(h.current.token, renewed.token);
  assert.equal(h.state.locked, false);
  assert.equal(h.state.saved, true);
  assert.deepEqual(h.events.map(([name]) => name), ['challenge', 'read', 'login', 'restored']);
});

test('several 401s share one prompt, cancelled or expired proof can be retried', async t => {
  const h = harness(t);
  h.current = session;
  h.state.saved = true;
  const original = h.deps.auth.loginBiometric;
  h.deps.auth.loginBiometric = async () => { throw { status: 400, code: 'BIOMETRIC_PROOF_INVALID' }; };
  await Promise.all([h.controller.sessionExpired(), h.controller.sessionExpired(), h.controller.sessionExpired()]);
  assert.equal(h.state.locked, true);
  assert.equal(h.state.saved, true);
  assert.match(h.state.notice, /重新验证/);
  assert.equal(h.events.filter(([name]) => name === 'read').length, 1);
  h.deps.auth.loginBiometric = original;
  await h.controller.restore();
  assert.equal(h.current.token, renewed.token);
  assert.equal(h.state.locked, false);
  assert.equal(h.events.filter(([name]) => name === 'challenge').length, 2);
});

test('an interrupted challenge cannot prompt or resume after logout', async t => {
  const h = harness(t);
  h.current = session;
  h.state.saved = true;
  let finish;
  h.deps.auth.biometricChallenge = () => new Promise(resolve => { finish = resolve; });
  const pending = h.controller.sessionExpired();
  h.current = null;
  await h.controller.forget();
  finish(challenge);
  await pending;
  assert.deepEqual(h.events, [['remove', { scope }]]);
  assert.equal(h.current, null);
});

test('failed server binding rolls back the local key and never enables login', async t => {
  const h = harness(t, false);
  h.current = session;
  h.deps.auth.registerBiometric = async () => { throw { status: 503 }; };
  await h.controller.setEnabled(true);
  assert.equal(h.state.saved, false);
  assert.equal(h.storage.size, 0);
  assert.deepEqual(h.events.map(([name]) => name), ['save', 'remove']);
  assert.match(h.state.notice, /绑定/);
});

test('a session without password enrollment cannot bind another device key', async t => {
  const h = harness(t, false);
  h.current = renewed;
  await h.controller.setEnabled(true);
  assert.equal(h.state.saved, false);
  assert.deepEqual(h.events, []);
  assert.match(h.state.notice, /密码/);
});

test('server outage does not prevent removal of the local signing key', async t => {
  const h = harness(t);
  await h.controller.initialize();
  h.deps.auth.removeBiometric = async () => { throw { status: 503 }; };
  await h.controller.setEnabled(false);
  assert.equal(h.state.saved, false);
  assert.deepEqual(h.events.at(-1), ['remove', { scope }]);
  assert.match(h.state.notice, /关闭本机/);
});
