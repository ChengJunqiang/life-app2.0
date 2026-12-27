import type { AppSession } from '../types';
import type { LifeApi } from './api';

type BiometricReason = 'NOT_ENROLLED' | 'WEAK_ONLY' | 'NO_HARDWARE' | 'HW_UNAVAILABLE'
  | 'SECURITY_UPDATE_REQUIRED' | 'UNSUPPORTED' | 'UNKNOWN' | 'NO_LOCK_SCREEN' | 'CHECK_FAILED';

interface BiometricStatus {
  available: boolean;
  saved: boolean;
  kind: 'face' | 'fingerprint' | 'biometric';
  reason?: BiometricReason;
}

export interface BiometricVault {
  status(options: { scope: string }): Promise<BiometricStatus>;
  save(options: { scope: string; userId: string }): Promise<{ publicKey: string }>;
  read(options: { scope: string; challenge: string }): Promise<{ userId: string; publicKey: string; signature: string }>;
  remove(options: { scope: string }): Promise<void>;
}

export function biometricState() {
  return {
    available: false, saved: false, busy: false, locked: false, offer: false,
    label: '生物识别', notice: '', reason: undefined as BiometricReason | undefined,
  };
}

export type BiometricState = ReturnType<typeof biometricState>;
interface Dependencies {
  vault: BiometricVault;
  scope: string;
  serverUrl: string;
  current(): AppSession | null;
  auth: Pick<LifeApi, 'registerBiometric' | 'removeBiometric' | 'biometricChallenge' | 'loginBiometric'>;
  logout(token: string): Promise<void>;
  restored(session: AppSession): void;
  signedOut(message: string): void;
}

const lockAfterMs = 5 * 60 * 1000;
const invalidated = '本机快捷登录已失效，请使用账号密码重新登录。';
const removalFailed = '未能确认本机快捷登录凭证已删除，请重试。';
const passwordRequired = '请先用账号密码登录，再开启快捷登录。如果刚用密码登录，请确认服务端已更新。';

export function unavailableMessage(reason?: BiometricReason) {
  switch (reason) {
    case 'WEAK_ONLY': return '当前录入的生物识别方式不符合快捷登录的安全要求。如果只录入了人脸，请尝试添加指纹。';
    case 'NOT_ENROLLED': return '系统未检测到可用于快捷登录的指纹或人脸。部分手机的人脸仅支持解锁屏幕，请尝试添加指纹。';
    case 'NO_LOCK_SCREEN': return '请先设置锁屏密码，再录入指纹或符合要求的人脸。';
    case 'NO_HARDWARE': return '这台设备没有支持快捷登录的生物识别硬件，请继续使用密码登录。';
    case 'HW_UNAVAILABLE': return '生物识别暂时不可用，请稍后再试。';
    case 'SECURITY_UPDATE_REQUIRED': return '请先安装手机的系统安全更新，再尝试开启快捷登录。';
    case 'UNSUPPORTED': return '当前系统不支持快捷登录所需的生物识别方式，请继续使用密码登录。';
    case 'CHECK_FAILED':
    case 'UNKNOWN': return '暂时无法确认生物识别状态，请稍后重试。';
    default: return '请在系统设置中检查生物识别是否已开启，并允许 Life 使用。';
  }
}

export function createBiometricController(state: BiometricState, deps: Dependencies) {
  const { vault, scope, serverUrl, auth } = deps;
  // A stale native callback or /auth/info must never resume a different session.
  let generation = 0;
  let activeRestore: Promise<void> | undefined;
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

  async function checkAvailability(attempt: number) {
    const result = await vault.status({ scope }).catch(() => null);
    if (attempt !== generation) return;
    const available = result?.available ?? false;
    const reason = result ? result.reason : 'CHECK_FAILED';
    if ((state.available !== available || state.reason !== reason) && !state.saved && state.notice !== removalFailed) {
      state.notice = '';
    }
    state.available = available;
    state.reason = reason;
    if (result) state.label = result.kind === 'face' ? 'Face ID' : result.kind === 'fingerprint' ? 'Touch ID' : '生物识别';
    return result;
  }

  // An enrollment change cannot restore a session, grant consent or unlock the app.
  async function refreshAvailability() {
    if (state.busy || state.locked) return;
    await checkAvailability(++generation);
  }

  async function initialize() {
    const attempt = ++generation;
    state.busy = true;
    try {
      const result = await checkAvailability(attempt);
      if (attempt !== generation) return;
      if (!result) {
        state.notice = '暂时无法使用生物识别，请使用账号密码登录。';
        return;
      }
      state.saved = result.saved;
      if (removalPending()) return forget();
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
    if (deps.current() !== session || state.busy || state.notice || !authorized || !state.available || !session.biometricEnrollment) return;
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
    if (!session || state.locked || state.busy || enabled === state.saved) return;
    if (session.serverUrl !== serverUrl) {
      state.notice = '登录服务地址已变更，请重新打开 Life 后再试。';
      return;
    }
    const attempt = ++generation;
    state.busy = true;
    state.notice = '';
    let enrolling = false;
    try {
      if (enabled) {
        // Recheck on every tap, even if the app started before enrollment.
        await checkAvailability(attempt);
        if (attempt !== generation || deps.current() !== session) return;
        if (!state.available) {
          state.notice = '未能开启快捷登录。' + unavailableMessage(state.reason);
          return;
        }
        if (!session.biometricEnrollment) {
          state.notice = passwordRequired;
          return;
        }
        // Until the server confirms registration the local key is provisional.
        enrolling = true;
        removalPending(true);
        const { publicKey } = await vault.save({ scope, userId: String(session.user.id) });
        if (attempt !== generation || deps.current() !== session) return;
        await auth.registerBiometric(session.token, session.biometricEnrollment, publicKey);
      } else {
        // Local deletion remains effective even when the server is offline.
        await vault.remove({ scope });
      }
      if (attempt !== generation) return;
      state.saved = enabled;
      removalPending(false);
      state.offer = false;
      preference(session.user.id, enabled);
      if (!enabled) {
        try { await auth.removeBiometric(session.token); }
        catch {
          if (attempt === generation) state.notice = '已关闭本机快捷登录。服务器暂未确认解绑。';
        }
      }
    } catch (error) {
      if (attempt !== generation) return;
      if (enrolling) {
        try {
          await vault.remove({ scope });
          if (attempt !== generation) return;
          removalPending(false);
        } catch {
          if (attempt === generation) state.notice = removalFailed;
          return;
        }
      }
      const { code, status } = (error ?? {}) as { code?: string; status?: number };
      state.notice = !enabled ? removalFailed
        : code === 'CANCELLED' ? '已取消验证，快捷登录未开启。'
        : status === 401 || code === 'BIOMETRIC_ENROLLMENT_REQUIRED' ? passwordRequired
        : status !== undefined ? '未能确认设备绑定，请检查网络后重试。'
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
    const pending = signIn(previous);
    activeRestore = pending;
    try { await pending; }
    finally { if (activeRestore === pending) activeRestore = undefined; }
  }

  async function signIn(previous: AppSession | null) {
    const attempt = ++generation;
    state.busy = true;
    state.notice = '';
    let prompting = false;
    try {
      const challenge = await auth.biometricChallenge();
      if (attempt !== generation) return;
      prompting = true;
      const { userId, publicKey, signature } = await vault.read({ scope, challenge });
      prompting = false;
      if (attempt !== generation) return;
      if (typeof userId !== 'string' || !/^[1-9]\d*$/.test(userId) || !publicKey || !signature ||
          (previous && userId !== String(previous.user.id))) {
        return invalidate(invalidated);
      }
      const next = await auth.loginBiometric(challenge, publicKey, signature);
      if (attempt !== generation || previous !== deps.current()) {
        if (!state.saved) void deps.logout(next.token).catch(() => {});
        return;
      }
      if (next.serverUrl !== serverUrl || String(next.user.id) !== userId) {
        void deps.logout(next.token).catch(() => {});
        return invalidate(invalidated);
      }
      deps.restored(next);
      state.locked = false;
    } catch (error) {
      if (attempt !== generation) return;
      const { status, code } = (error ?? {}) as { status?: number; code?: string };
      if ((status === 401 && code === 'BIOMETRIC_REVOKED') || (prompting && code === 'INVALIDATED')) {
        return invalidate(invalidated);
      }
      if (!prompting) {
        state.notice = status === 403 ? '当前账号没有访问权限，请联系管理员。'
          : status === 429 ? '请求过于频繁，请稍后重试。'
          : code === 'BIOMETRIC_PROOF_INVALID' ? '本次验证已失效，请重新验证。'
          : '暂时无法确认登录状态，请检查网络后重试。';
      } else {
        state.notice = code === 'CANCELLED' ? '已取消验证，可重试或使用密码登录。'
          : '生物识别未通过，请重试或使用密码登录。';
      }
    } finally {
      if (attempt === generation) state.busy = false;
    }
  }

  // An ordinary 401 only expires the access token. Coalesce simultaneous
  // failures and never replay a ledger write after obtaining a new session.
  function sessionExpired() {
    if (!state.saved || !deps.current()) return;
    if (state.locked) return activeRestore ?? Promise.resolve();
    if (state.busy) return;
    state.locked = true;
    return restore();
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

  return { initialize, refreshAvailability, passwordLogin, decline, setEnabled, restore, sessionExpired, lockIfNeeded, forget, dispose };
}
