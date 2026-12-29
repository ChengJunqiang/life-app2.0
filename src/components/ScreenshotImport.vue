<template>
  <section class="screenshot" aria-labelledby="screenshot-title">
    <h2 id="screenshot-title">截图记账</h2>
    <p>选择一张订单或支付详情截图，识别名称、实付金额和日期。核对后再确认记账。</p>
    <div class="notice">
      截图将上传到 Life 服务器识别，不会随账目保存。
      <strong v-if="!api.usesHttps">当前使用 HTTP，传输未加密。</strong>
      请先遮挡卡号、地址等敏感信息。
    </div>
    <input ref="picker" type="file" accept="image/png,image/jpeg,image/webp" hidden @change="selectFile" />
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="actions">
      <button type="button" class="button button-secondary" @click="emit('cancel')">取消</button>
      <button type="button" class="button button-primary" :disabled="busy || !active" @click="picker?.click()">
        <span aria-live="polite">{{ busy ? '正在识别…' : error ? '重新选择截图' : '选择截图' }}</span>
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import type { LifeApi } from '../services/api';
import type { ItemDraft } from '../types';
import { prepareScreenshot } from '../utils/screenshot';

const props = defineProps<{ api: LifeApi; active: boolean }>();
const emit = defineEmits<{ recognized: [draft: ItemDraft, preview: string]; cancel: [] }>();
const picker = ref<HTMLInputElement>();
const pending = shallowRef<File>();
const busy = ref(false);
const error = ref('');
const controller = new AbortController();

function selectFile(event: Event) {
  const input = event.target as HTMLInputElement;
  if (!busy.value) pending.value = input.files?.[0];
  input.value = '';
}

// The native picker can put Life in the background. Wait for the same session to unlock.
watch([pending, () => props.active], async ([file, active]) => {
  if (!file || !active || busy.value) return;
  const api = props.api;
  pending.value = undefined;
  busy.value = true;
  error.value = '';
  try {
    const imageUrl = await prepareScreenshot(file);
    if (controller.signal.aborted || api !== props.api) return;
    if (!props.active) {
      pending.value = file;
      return;
    }
    const draft = await api.recognizeScreenshot(imageUrl, controller.signal);
    if (!controller.signal.aborted && api === props.api) emit('recognized', draft, imageUrl);
  } catch (cause) {
    if (!controller.signal.aborted) error.value = cause instanceof Error ? cause.message : '识别失败，请重新选择截图。';
  } finally {
    busy.value = false;
  }
});
onBeforeUnmount(() => controller.abort());
</script>

<style scoped>
.screenshot { padding: 24px; }
h2 { margin: 0; font-size: 23px; }
p { font-size: 14px; line-height: 1.7; margin: 12px 0; }
.actions { display: grid; grid-template-columns: 1fr 2fr; gap: 10px; margin-top: 20px; }
</style>
