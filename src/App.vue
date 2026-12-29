<template>
  <div v-show="!bio.locked" class="app-shell">
    <header class="app-header">
      <a class="brand" href="#" aria-label="Life 首页" @click.prevent="activeTab = canUseItems ? 'items' : 'coffee'">
        <span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 32 32" fill="none"><path d="M9 6v20h15M16 6v13h8" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
        <span>life<span class="brand-dot">.</span></span>
      </a>
      <div v-if="session" class="account-menu">
        <span class="account-name">{{ session.user.name }}</span>
        <button class="logout-button" type="button" @click="logout">退出</button>
      </div>
      <span v-else class="header-caption">好好生活，慢慢记录</span>
    </header>

    <p v-if="!online" class="offline-banner" role="status">当前无网络，请保留表单，联网后重试。</p>

    <main v-if="session && api" :key="`session-${sessionGeneration}`" class="app-content">
      <p v-if="bio.notice && !bio.offer && activeTab !== 'settings'" class="notice" role="status">{{ bio.notice }}</p>
      <CoffeeView v-if="activeTab === 'coffee' && !bio.locked" :api="api" />
      <p v-if="!canUseItems" class="scope-note">当前账号没有财务管理权限。如需使用账目功能，请联系管理员授权后重新登录。</p>
      <template v-else>
      <p v-if="session.user.isAdmin === 0 && activeTab !== 'coffee'" class="scope-note">管理员视图 · 明细与统计包含全部用户的数据，与 Web 版范围一致。</p>
      <ItemsView v-show="activeTab === 'items'" :api="api" :revision="0" :hide-income="hideIncome"
        :active="activeTab === 'items' && !bio.locked" @saved="revision += 1" />
      <StatisticsView v-if="statisticsVisited" v-show="activeTab === 'statistics'" :api="api" :revision="revision" :hide-income="hideIncome" />
      <ExpenseAnalysisView v-if="canAnalyze" v-show="activeTab === 'analysis'" :api="api" :user-id="session.user.id"
        :active="activeTab === 'analysis' && !bio.locked" @open-items="activeTab = 'items'" />
      <SettingsView v-if="activeTab === 'settings'" :hide-income="hideIncome" :save-notice="preferenceSaveNotice"
        :biometric="nativeBiometrics ? bio : undefined" @update:hide-income="setHideIncome" @update:biometric="setBiometric"
        @refresh-biometric="biometrics?.refreshAvailability()" />
      </template>
    </main>
    <main v-else key="login" class="login-content">
      <LoginView :server-url="serverUrl" :notice="bio.notice || loginNotice" :busy="bio.busy"
        :quick-login="bio.saved ? bio.label : ''" @unlock="biometrics?.restore()" @logged-in="passwordLogin" />
    </main>

    <nav v-if="session && canUseItems" class="bottom-navigation" aria-label="主导航">
      <button type="button" :class="{ active: activeTab === 'items' }" :aria-current="activeTab === 'items' ? 'page' : undefined" @click="activeTab = 'items'">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="3"/><path d="M9 8h6M9 12h6M9 16h3"/></svg>
        <span>账目</span>
      </button>
      <button type="button" :class="{ active: activeTab === 'statistics' }" :aria-current="activeTab === 'statistics' ? 'page' : undefined" @click="showStatistics">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 20V10M12 20V4M19 20v-7M3 21h18"/></svg>
        <span>统计</span>
      </button>
      <button v-if="canAnalyze" type="button" :class="{ active: activeTab === 'analysis' }" :aria-current="activeTab === 'analysis' ? 'page' : undefined" @click="activeTab = 'analysis'">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M10 3.2a9 9 0 1 0 10.8 10.8H10z"/><path d="M14 3a8 8 0 0 1 7 7h-7z"/></svg>
        <span>分析</span>
      </button>
      <button type="button" :class="{ active: activeTab === 'coffee' }" :aria-current="activeTab === 'coffee' ? 'page' : undefined" @click="activeTab = 'coffee'">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 9h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9zm13 1h2a3 3 0 0 1 0 6h-2M6 3v2m4-2v2m4-2v2"/></svg>
        <span>咖啡</span>
      </button>
      <button type="button" :class="{ active: activeTab === 'settings' }" :aria-current="activeTab === 'settings' ? 'page' : undefined" @click="activeTab = 'settings'">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/></svg>
        <span>设置</span>
      </button>
    </nav>
  </div>
  <BiometricDialog v-if="bio.locked || bio.offer" :biometric="bio"
    @confirm="bio.locked ? biometrics?.restore() : biometrics?.setEnabled(true)"
    @dismiss="bio.locked ? logout() : biometrics?.decline()" />
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import type { PluginListenerHandle } from '@capacitor/core';
import BiometricDialog from './components/BiometricDialog.vue';
import LoginView from './views/LoginView.vue';
import ItemsView from './views/ItemsView.vue';
import StatisticsView from './views/StatisticsView.vue';
import ExpenseAnalysisView from './views/ExpenseAnalysisView.vue';
import CoffeeView from './views/CoffeeView.vue';
import SettingsView from './views/SettingsView.vue';
import { createLifeApi, normalizeServerUrl, type LifeApi } from './services/api';
import { canAnalyzeExpenses } from './services/expenseAnalysis';
import { biometricState, createBiometricController } from './services/biometrics';
import { nativeBiometrics } from './services/biometricNative';
import { readHideIncomePreference, saveHideIncomePreference } from './services/preferences';
import { resolveAppServer, resolveServerConfig } from './config/server';
import type { AppSession } from './types';

// Sessions stay in memory. A bound device can sign in again with a fresh challenge.
const session = shallowRef<AppSession | null>(null);
const api = shallowRef<LifeApi | null>(null);
const isProd = import.meta.env.MODE === 'prod';
const serverUrl = ref(resolveAppServer(import.meta.env.MODE, {
  VITE_API_BASE_URL: import.meta.env.VITE_API_BASE_URL,
  VITE_PROD_API_BASE_URL: import.meta.env.VITE_PROD_API_BASE_URL,
}, import.meta.env.DEV).serverUrl);
const sessionGeneration = ref(0);
const loginNotice = ref('');
const activeTab = ref<'items' | 'statistics' | 'analysis' | 'coffee' | 'settings'>('items');
const hideIncome = ref(true);
const preferenceSaveNotice = ref('');
const statisticsVisited = ref(false);
const revision = ref(0);
const online = ref(navigator.onLine);
const canUseItems = computed(() => session.value?.user.isAdmin === 0 || session.value?.user.menuPermissions?.includes('item') === true);
const canAnalyze = computed(() => !!session.value && canAnalyzeExpenses(session.value.user));
watch([canUseItems, canAnalyze], ([items, analysis]) => {
  if (session.value && !items) activeTab.value = 'coffee';
  else if (!analysis && activeTab.value === 'analysis') activeTab.value = 'items';
});
watch(activeTab, (next, previous) => {
  if (next === 'analysis' || previous === 'analysis' || next === 'coffee' || previous === 'coffee') window.scrollTo(0, 0);
}, { flush: 'post' });
const bio = reactive(biometricState());
let biometrics: ReturnType<typeof createBiometricController> | undefined;
let foregroundListener: PluginListenerHandle | undefined;
let disposed = false;

async function prepareBiometrics() {
  const vault = nativeBiometrics;
  if (!vault) return;
  bio.busy = true;
  try {
    const config = resolveServerConfig(serverUrl.value, import.meta.env.DEV);
    const address = normalizeServerUrl(config.serverUrl, config.allowHttp);
    const controller = createBiometricController(bio, {
      vault, serverUrl: address, scope: (isProd ? 'prod:' : 'dev:') + address,
      current: () => session.value,
      auth: createLifeApi(config),
      logout: token => createLifeApi({ ...config, token }).logout(),
      restored(next) {
        // Keep the editor and its unsaved draft when resuming the same session.
        if (session.value?.user.id === next.user.id && session.value.user.isAdmin === next.user.isAdmin) session.value = next;
        else startSession(next);
      },
      signedOut: clearSession,
    });
    foregroundListener = await vault.addListener('foreground', async ({ elapsedMs }) => {
      const locked = controller.lockIfNeeded(elapsedMs);
      await nextTick();
      if (locked) await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await vault.reveal().catch(() => {});
      if (disposed) return;
      if (locked) void controller.restore();
      else void controller.refreshAvailability();
    });
    if (disposed) {
      await foregroundListener.remove();
      return;
    }
    biometrics = controller;
    await vault.reveal();
    await controller.initialize();
  } catch {
    bio.busy = false;
    bio.notice = '生物识别暂不可用，请使用账号密码登录。';
  }
}

function setBiometric(enabled: boolean) {
  if (biometrics) void biometrics.setEnabled(enabled);
  else bio.notice = '无法连接系统生物识别服务，请重新打开 Life 后再试。';
}

function clearSession(message: string) {
  sessionGeneration.value += 1;
  session.value = null;
  api.value = null;
  loginNotice.value = message;
  activeTab.value = 'items';
  statisticsVisited.value = false;
  revision.value = 0;
  hideIncome.value = true;
  preferenceSaveNotice.value = '';
}

function startSession(next: AppSession) {
  const generation = ++sessionGeneration.value;
  hideIncome.value = readHideIncomePreference({ serverUrl: next.serverUrl, userId: next.user.id });
  preferenceSaveNotice.value = '';
  serverUrl.value = next.serverUrl;
  api.value = createLifeApi({
    ...resolveServerConfig(next.serverUrl, import.meta.env.DEV),
    // Keep this API instance (and unsaved forms) when only the token changes.
    get token() { return sessionGeneration.value === generation ? session.value?.token : undefined; },
    onUnauthorized: () => {
      // Late responses from a previous account must not clear a newer session.
      if (session.value && sessionGeneration.value === generation) {
        const renewal = biometrics?.sessionExpired();
        if (renewal) return renewal;
        clearSession('登录已过期，请重新登录。');
        if (!bio.saved) void biometrics?.forget();
      }
    },
  });
  session.value = next;
  activeTab.value = canUseItems.value ? 'items' : 'coffee';
  loginNotice.value = '';
}

function passwordLogin(next: AppSession) {
  startSession(next);
  void biometrics?.passwordLogin(next, canUseItems.value);
}

function logout() {
  const request = api.value?.logout();
  clearSession('已退出登录。');
  void biometrics?.forget();
  const generation = sessionGeneration.value;
  void request?.catch(() => {
    if (!session.value && sessionGeneration.value === generation) {
      loginNotice.value = '已退出本机登录。服务器暂未确认退出，原会话将按服务端规则到期。';
    }
  });
}

function showStatistics() {
  statisticsVisited.value = true;
  activeTab.value = 'statistics';
}

function setHideIncome(value: boolean) {
  const current = session.value;
  if (!current) return;
  hideIncome.value = value;
  const saved = saveHideIncomePreference({ serverUrl: current.serverUrl, userId: current.user.id }, value);
  preferenceSaveNotice.value = saved ? '' : '本次更改已生效，暂时无法保存到本机。';
}

function updateConnection() { online.value = navigator.onLine; }
onMounted(() => {
  void prepareBiometrics();
  window.addEventListener('online', updateConnection);
  window.addEventListener('offline', updateConnection);
});
onBeforeUnmount(() => {
  disposed = true;
  biometrics?.dispose();
  void foregroundListener?.remove();
  window.removeEventListener('online', updateConnection);
  window.removeEventListener('offline', updateConnection);
});
</script>
