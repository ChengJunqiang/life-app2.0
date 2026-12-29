<template>
  <dialog ref="sheet" aria-label="咖啡手记详情" @close="emit('close')" @click.self="sheet?.close()">
    <article>
      <header>
        <span>咖啡手记</span>
        <button type="button" autofocus @click="sheet?.close()">关闭</button>
      </header>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <button v-if="error" type="button" class="button button-secondary" @click="load">重新加载</button>
      <p v-else-if="!coffee" role="status">正在读取手记…</p>
      <template v-else>
        <h3>{{ coffee.name }}</h3>
        <p class="meta">
          {{ coffee.at }} · {{ coffee.kind === 'home' ? '自制' : '外购' }}
          <b v-if="coffee.rating" :aria-label="coffee.rating + ' 星'">{{ '★'.repeat(coffee.rating) }}</b>
        </p>
        <dl v-if="fields.length">
          <div v-for="[label, value] in fields" :key="label">
            <dt>{{ label }}</dt><dd>{{ value }}</dd>
          </div>
        </dl>
        <p v-if="coffee.review" class="review">{{ coffee.review }}</p>
      </template>
    </article>
  </dialog>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import { ApiError, type LifeApi } from '../../services/api';
import type { CoffeeDetail } from '../../types';

const props = defineProps<{ api: LifeApi; id: number }>();
const emit = defineEmits<{ close: []; reload: [] }>();
const sheet = ref<HTMLDialogElement>();
const coffee = shallowRef<CoffeeDetail>();
const error = ref('');

function format(value: number | null, unit: string) {
  return value == null ? '' : value + ' ' + unit;
}
const fields = computed(() => {
  const cup = coffee.value;
  if (!cup) return [];
  return [
    ['咖啡店', cup.shop], ['咖啡豆', cup.beans], ['制作方式', cup.method], ['研磨度', cup.grind],
    ['粉量', format(cup.dose, 'g')], ['注水量', format(cup.water, 'g')], ['水温', format(cup.temperature, '℃')],
    ['萃取时间', format(cup.seconds, '秒')], ['出液量', format(cup.yieldGrams, 'g')],
  ].filter(([, value]) => value);
});
async function load() {
  error.value = '';
  try {
    coffee.value = await props.api.getCoffeeDetail(props.id);
  } catch (cause) {
    // The note may have been removed, or the owner may have revoked access in EatWhat.
    if (cause instanceof ApiError && (cause.status === 404 || cause.status === 403)) {
      emit('reload');
      return;
    }
    error.value = cause instanceof Error ? cause.message : '暂时无法读取手记。';
  }
}
onMounted(() => {
  sheet.value?.showModal();
  void load();
});
</script>

<style scoped>
dialog {
  background: var(--dialog-bg, #fffefa);
  color: var(--text);
  border: 0;
  padding: 0;
  width: min(560px, 100%);
  max-width: 100%;
  max-height: 80vh;
  margin: auto auto 0;
  border-radius: 22px 22px 0 0;
  overscroll-behavior: contain;
}
dialog::backdrop { background: #0d27385c; }
article { padding: 12px 22px calc(28px + env(safe-area-inset-bottom)); overflow-wrap: anywhere; font-size: 14px; }
header, .meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; color: var(--quiet); }
header button { background: none; color: var(--accent); border: 0; padding: 0; min-height: 44px; min-width: 44px; font-weight: 600; }
.error { margin-bottom: 12px; }
h3 { font-size: 23px; margin: 6px 0 10px; }
.meta { font-size: 13px; margin: 0; }
.meta b { color: #a45c19; }
dl { margin: 18px 0 0; border-bottom: 1px solid var(--line); }
dl div { display: grid; grid-template-columns: 6em minmax(0, 1fr); border-top: 1px solid var(--line); padding: 10px 0; }
dt { color: var(--quiet); }
dd { margin: 0; }
.review { margin: 18px 0 0; white-space: pre-wrap; line-height: 1.7; }
</style>
