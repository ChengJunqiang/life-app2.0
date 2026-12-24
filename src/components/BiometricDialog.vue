<template>
  <dialog ref="dialog" class="panel biometric-dialog" :class="{ locked: biometric.locked }"
    aria-labelledby="biometric-title" aria-describedby="biometric-dialog-description"
    @cancel.prevent="!biometric.locked && !biometric.busy && emit('dismiss')">
    <div class="lock-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
        <rect x="4" y="10" width="16" height="12" rx="3"/><path d="M7 10V7a5 5 0 0 1 10 0v3M12 15v2"/>
      </svg>
    </div>
    <h2 id="biometric-title">{{ biometric.locked ? 'Life 已锁定' : '开启' + biometric.label + '快捷登录？' }}</h2>
    <p id="biometric-dialog-description">
      {{ biometric.locked ? '已在后台停留至少 5 分钟，请验证身份后继续。' :
        '仅在本机安全保存登录凭证，不保存密码。重新打开 App 或在后台停留 5 分钟后，需要验证身份。' }}
    </p>
    <p v-if="!biometric.locked">本机已录入且符合安全要求的生物特征均可用于验证。登录有效期为 12 小时。</p>
    <p v-if="biometric.notice" class="notice" role="status">{{ biometric.notice }}</p>
    <button type="button" class="button button-primary" :disabled="biometric.busy" @click="emit('confirm')">
      {{ biometric.busy ? '正在验证…' : biometric.locked ? '使用' + biometric.label + '解锁' : '开启快捷登录' }}
    </button>
    <button type="button" class="button button-secondary" :disabled="biometric.busy" @click="emit('dismiss')">
      {{ biometric.locked ? '退出并用密码登录' : '暂不开启' }}
    </button>
  </dialog>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import type { BiometricState } from '../services/biometrics';

defineProps<{ biometric: BiometricState }>();
const emit = defineEmits<{ confirm: []; dismiss: [] }>();
const dialog = ref<HTMLDialogElement>();
onMounted(() => dialog.value?.showModal());
onBeforeUnmount(() => dialog.value?.close());
</script>

<style scoped>
.biometric-dialog { width: min(380px, 100% - 36px); padding: 26px 22px 22px; text-align: center; color: var(--text); background: var(--dialog-bg, #fffefa); }
.biometric-dialog::backdrop { background: rgba(23, 35, 20, .45); }
.biometric-dialog.locked::backdrop { background: var(--surface); }
.lock-icon { margin: 0 auto; width: 52px; height: 52px; display: grid; place-items: center; border-radius: 50%; color: var(--accent); background: var(--accent-soft, #edf2e4); }
.lock-icon svg { width: 26px; }
h2 { margin: 18px 0 12px; font-size: 20px; }
p { color: var(--muted); font-size: 14px; line-height: 1.65; margin: 8px 0; }
.button { width: 100%; margin-top: 12px; }
</style>
