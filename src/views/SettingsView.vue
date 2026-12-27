<template>
  <section class="settings-view" aria-labelledby="settings-title">
    <div class="page-heading">
      <div><p class="eyebrow">按自己的习惯记录</p><h2 id="settings-title">设置</h2></div>
    </div>
    <section class="panel settings-panel" aria-labelledby="display-settings-title">
      <h3 id="display-settings-title">显示偏好</h3>
      <label class="setting-row" for="hide-income-setting">
        <span class="setting-copy">
          <span class="setting-title">隐藏收入</span>
          <span id="hide-income-description" class="setting-description">默认开启，隐藏收入明细、收入统计及结余，支出和转账照常显示。关闭后可查看和记录收入。</span>
        </span>
        <span class="switch-control">
          <input id="hide-income-setting" type="checkbox" role="switch" :checked="hideIncome" aria-describedby="hide-income-description" @change="updateHideIncome" />
          <span class="switch-track" aria-hidden="true"></span>
        </span>
      </label>
      <p class="setting-note">此设置只影响当前账号在这台设备上的显示，不会修改或删除云端数据。</p>
    </section>
    <p v-if="saveNotice" class="notice" role="status">{{ saveNotice }}</p>
    <section v-if="biometric" class="panel settings-panel" aria-labelledby="security-title">
      <h3 id="security-title">登录与安全</h3>
      <label class="setting-row" for="biometric-setting">
        <span class="setting-copy">
          <span class="setting-title">{{ biometric.label }}快捷登录</span>
          <span id="biometric-description" class="setting-description">
            {{ biometric.available || biometric.saved ? '重新打开 App、在后台停留满 5 分钟或登录过期时，可用生物识别继续。修改密码或连续 90 天未使用快捷登录后，需重新绑定。'
              : biometric.notice ? '点击开关可重新检测生物识别。' : unavailableMessage(biometric.reason) }}
          </span>
        </span>
        <span class="switch-control">
          <input id="biometric-setting" type="checkbox" role="switch" :checked="biometric.saved"
            :disabled="biometric.busy"
            aria-describedby="biometric-description" @change="updateBiometric" />
          <span class="switch-track" aria-hidden="true"></span>
        </span>
      </label>
      <div ref="feedback" class="biometric-feedback">
        <p v-if="biometric.notice && !biometric.offer" class="notice" role="status">{{ biometric.notice }}</p>
        <template v-if="openBiometricSettings && !biometric.saved && !biometric.available && canEnroll">
          <button type="button" class="button button-secondary" :disabled="biometric.busy" @click="openSettings">前往系统设置</button>
          <p v-if="settingsError" class="notice" role="status">无法打开系统设置，请手动进入手机的安全设置添加指纹。</p>
        </template>
      </div>
      <p class="setting-note">本机已录入且符合安全要求的生物特征均可用于验证。关闭快捷登录或退出账号会删除本机登录凭证。</p>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { unavailableMessage, type BiometricState } from '../services/biometrics';
import { openBiometricSettings } from '../services/biometricNative';
const props = defineProps<{ hideIncome: boolean; saveNotice: string; biometric?: BiometricState }>();
const emit = defineEmits<{ 'update:hideIncome': [value: boolean]; 'update:biometric': [value: boolean]; 'refresh-biometric': [] }>();
const settingsError = ref(false);
const feedback = ref<HTMLElement>();
const canEnroll = computed(() => ['WEAK_ONLY', 'NOT_ENROLLED', 'NO_LOCK_SCREEN'].includes(props.biometric?.reason ?? ''));
onMounted(() => { if (props.biometric) emit('refresh-biometric'); });
watch([() => props.biometric?.notice, settingsError], ([notice, failed]) => {
  if ((notice || failed) && !props.biometric?.offer) feedback.value?.scrollIntoView({ block: 'nearest' });
}, { flush: 'post' });
function updateBiometric(event: Event) {
  const input = event.target as HTMLInputElement;
  const enabled = input.checked;
  // Show the committed state until the system confirms the change.
  input.checked = !!props.biometric?.saved;
  settingsError.value = false;
  emit('update:biometric', enabled);
}
async function openSettings() {
  settingsError.value = false;
  try { await openBiometricSettings?.(); }
  catch { settingsError.value = true; }
}

function updateHideIncome(event: Event) {
  emit('update:hideIncome', (event.target as HTMLInputElement).checked);
}
</script>

<style scoped>
.settings-view { display: grid; gap: 18px; }
.settings-view .page-heading { margin-bottom: 2px; }
.settings-panel { padding: 22px; }
.settings-panel h3 { margin: 0 0 8px; font-size: 16px; font-weight: 650; }
.setting-row { display: flex; align-items: center; justify-content: space-between; gap: 20px; min-height: 80px; padding: 14px 0; cursor: pointer; }
.setting-copy { display: grid; gap: 8px; min-width: 0; }
.setting-title { font-size: 15px; font-weight: 600; }
.setting-description, .setting-note { color: #74816d; font-size: 12px; line-height: 1.7; }
.setting-note { margin: 12px 0 0; padding-top: 16px; border-top: 1px solid var(--line); }
.biometric-feedback { display: grid; gap: 10px; scroll-margin-bottom: calc(85px + env(safe-area-inset-bottom)); }
.switch-control { position: relative; display: inline-flex; flex: 0 0 48px; width: 48px; height: 32px; align-items: center; }
.switch-control input { position: absolute; z-index: 1; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.switch-track { display: block; width: 48px; height: 28px; border-radius: 18px; background: #c9d0c2; transition: background-color .15s; }
.switch-track::after { content: ''; position: absolute; left: 3px; top: 5px; width: 22px; height: 22px; border-radius: 50%; background: #fffefa; transition: transform .15s; }
.switch-control input:checked + .switch-track { background: var(--accent); }
.switch-control input:checked + .switch-track::after { transform: translateX(20px); }
.switch-control input:focus-visible + .switch-track { outline: 3px solid var(--focus, #789265); outline-offset: 3px; }
.switch-control input:disabled + .switch-track { opacity: .55; }
</style>
