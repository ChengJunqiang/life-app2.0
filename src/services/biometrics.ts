import type { AppSession, ServerUser } from '../types';

export interface BiometricVault {
  status(options: { scope: string }): Promise<{
    available: boolean; saved: boolean; kind: 'face' | 'fingerprint' | 'biometric';
  }>;
  save(options: { scope: string; token: string; userId: string }): Promise<void>;
  read(options: { scope: string }): Promise<{ token: string; userId: string }>;
  remove(options: { scope: string }): Promise<void>;
}

export function biometricState() {
  return {
    available: false, saved: false, busy: false, locked: false, offer: false,
    label: '生物识别', notice: '',
  };
}

export type BiometricState = ReturnType<typeof biometricState>;
interface Dependencies {
  vault: BiometricVault;
  scope: string;
  serverUrl: string;
  current(): AppSession | null;
  checkToken(token: string): Promise<ServerUser>;
  restored(session: AppSession): void;
  signedOut(message: string): void;
}

const lockAfterMs = 5 * 60 * 1000;
const expired = '登录已过期，请使用账号密码重新登录。';
const invalidated = '本机快捷登录已失效，请使用账号密码重新登录。';
const removalFailed = '未能确认本机快捷登录凭证已删除，请重试。';

export function createBiometricController(state: BiometricState, deps: Dependencies) {
  const { vault, scope, serverUrl } = deps;
  // A stale native callback or /auth/info must never resume a different session.
  let generation = 0;
  const pendingRemoval = 'life:biometric:remove:v1:' + encodeURIComponent(scope);

  // If logout is interrupted, retry deletion before offering a saved session.
  // A blocked storage API must never prevent the native deletion itself.
  function removalPending(pending?: boolean) {
    try {
      if (pending === true) window.localStorage.setItem(pendingRemoval, 'true');
      if (pending === false) window.localStorage.removeItem(pendingRemoval);
      return window.localStorage.getItem(pendingRemoval) === 'true';
    } catch { return false; }
  }

  function preference(userId: number, enabled?: boolean) {
    // Only an opt-in decision lives here. It cannot unlock or supply a credential.
    const key = 'life:biometric:consent:v1:' + encodeURIComponent(scope) + ':' + userId;
    try {
      if (enabled !== undefined) window.localStorage.setItem(key, String(enabled));
      return window.localStorage.getItem(key);
    } catch { return null; }
  }

  async function initialize() {
    const attempt = ++generation;
    state.busy = true;
    try {
      const result = await vault.status({ scope });
      if (attempt !== generation) return;
      state.available = result.available;
      state.saved = result.saved;
      state.label = result.kind === 'face' ? 'Face ID' : result.kind === 'fingerprint' ? 'Touch ID' : '生物识别';
      if (removalPending()) return forget();
    } catch {
      if (attempt === generation) state.notice = '暂时无法使用生物识别，请使用账号密码登录。';
    } finally {
      if (attempt === generation) state.busy = false;
    }
    if (attempt === generation && state.saved && state.available) await restore();
  }

  async function forget() {
    const attempt = ++generation;
    Object.assign(state, { busy: true, saved: false, locked: false, offer: false, notice: '' });
    removalPending(true);
    try {
      await vault.remove({ scope });
      if (attempt === generation) removalPending(false);
    } catch {
      if (attempt === generation) state.notice = removalFailed;
    } finally {
      if (attempt === generation) state.busy = false;
    }
  }

  async function passwordLogin(session: AppSession, authorized: boolean) {
    // Only one account can be offered for quick login on this server.
    await forget();
    if (deps.current() !== session || state.busy || state.notice || !authorized || !state.available) return;
    const consent = preference(session.user.id);
    if (consent === 'true') await setEnabled(true);
    else if (consent !== 'false') state.offer = true;
  }

  function decline() {
    const session = deps.current();
    if (!session || !state.offer || state.busy) return;
    state.offer = false;
    preference(session.user.id, false);
  }

  async function setEnabled(enabled: boolean) {
    const session = deps.current();
    if (!session || state.locked || state.busy || session.serverUrl !== serverUrl) return;
    const attempt = ++generation;
    state.busy = true;
    state.notice = '';
    try {
      if (enabled) {
        await vault.save({ scope, token: session.token, userId: String(session.user.id) });
      } else {
        await vault.remove({ scope });
      }
      if (attempt !== generation) return;
      state.saved = enabled;
      removalPending(false);
      state.offer = false;
      preference(session.user.id, enabled);
    } catch (error) {
      if (attempt !== generation) return;
      const cancelled = (error as { code?: string })?.code === 'CANCELLED';
      state.notice = !enabled ? removalFailed : cancelled
        ? '已取消验证，快捷登录未开启。'
        : '未能开启快捷登录，请检查系统中的生物识别设置后重试。';
    } finally {
      if (attempt === generation) state.busy = false;
    }
  }

  function invalidate(message: string) {
    deps.signedOut(message);
    return forget();
  }

  async function restore() {
    const previous = deps.current();
    if (!state.saved || state.busy || (previous && !state.locked)) return;
    const attempt = ++generation;
    state.busy = true;
    state.notice = '';
    let verifying = false;
    try {
      const { token, userId } = await vault.read({ scope });
      if (attempt !== generation) return;
      if (typeof token !== 'string' || typeof userId !== 'string' ||
          !/^[a-f0-9]{64}$/i.test(token) || !/^[1-9]\d*$/.test(userId) ||
          (previous && (token !== previous.token || userId !== String(previous.user.id)))) {
        return invalidate(invalidated);
      }
      verifying = true;
      const user = await deps.checkToken(token);
      if (attempt !== generation || previous !== deps.current()) return;
      if (String(user.id) !== userId) return invalidate(invalidated);
      deps.restored({ serverUrl, token, user });
      state.locked = false;
    } catch (error) {
      if (attempt !== generation) return;
      const { status, code } = (error ?? {}) as { status?: number; code?: string };
      if (verifying && status === 401) return invalidate(expired);
      if (!verifying && code === 'INVALIDATED') return invalidate(invalidated);
      if (verifying) {
        state.notice = status === 403 ? '当前账号没有访问权限，请联系管理员。'
          : status === 429 ? '请求过于频繁，请稍后重试。'
          : '暂时无法确认登录状态，请检查网络后重试。';
      } else {
        state.notice = code === 'CANCELLED' ? '已取消验证，可重试或使用密码登录。'
          : '生物识别未通过，请重试或使用密码登录。';
      }
    } finally {
      if (attempt === generation) state.busy = false;
    }
  }

  // Called synchronously before the native privacy cover is removed. Native
  // elapsed time still advances while the WebView's timers are suspended.
  function lockIfNeeded(elapsedMs: number) {
    if (!state.saved || elapsedMs < lockAfterMs) return false;
    ++generation;
    state.busy = false;
    state.locked = !!deps.current();
    state.notice = '';
    return state.locked;
  }

  function dispose() { ++generation; }

  return { initialize, passwordLogin, decline, setEnabled, restore, lockIfNeeded, forget, dispose };
}
