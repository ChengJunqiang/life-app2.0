<template>
  <section class="coffee" aria-labelledby="coffee-title">
    <header class="page-heading">
      <h2 id="coffee-title">咖啡统计</h2>
      <button type="button" class="text-action" :disabled="loading || saving" @click="refresh">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10a8 8 0 1 0-1 6M20 4v6h-6"/></svg>刷新
      </button>
    </header>

    <div v-if="loading" class="panel status" role="status">正在读取咖啡统计…</div>
    <div v-else-if="error" class="panel status" role="alert">
      <p class="error">{{ error }}</p>
      <button type="button" class="button button-secondary" @click="refresh">重新加载</button>
    </div>
    <form v-else-if="!account" class="panel pairing" @submit.prevent="changeLink(true)">
      <img src="../assets/coffee.svg" alt="" />
      <h3>关联 EatWhat</h3>
      <p>关联后，在 Life 网页和 App 都能查看自己记录的咖啡、评分和口味偏好。</p>
      <p>登录 EatWhat，点「关联 Life」→「生成关联码」，保持登录并在 5 分钟内输入关联码。</p>
      <label class="field">一次性关联码
        <input v-model="code" autocapitalize="characters" autocomplete="one-time-code" autocorrect="off" spellcheck="false"
          placeholder="XXXX-XXXX-XXXX" maxlength="36" :disabled="saving" required @input="linkError = ''" />
      </label>
      <p v-if="linkError" role="alert" class="error">{{ linkError }}</p>
      <button type="submit" class="button button-primary" :disabled="saving || !code.trim()">{{ saving ? '正在关联…' : '确认关联' }}</button>
    </form>
    <template v-else>
      <div class="account">
        <span>EatWhat · {{ account.displayName }} <small>@{{ account.username }}</small></span>
        <button type="button" class="text-action" :disabled="saving" @click="confirm?.showModal()">解除关联</button>
      </div>
      <dialog ref="confirm" aria-labelledby="unlink-title" @click.self="confirm?.close()">
        <section>
          <h3 id="unlink-title">解除与 EatWhat 的关联？</h3>
          <p>解除后，Life 网页和 App 都无法再查看 @{{ account.username }} 的统计。EatWhat 中的手记会保留。</p>
          <div class="actions">
            <button type="button" class="button button-secondary" autofocus @click="confirm?.close()">取消</button>
            <button type="button" class="button button-danger" @click="changeLink(false)">确认解除</button>
          </div>
        </section>
      </dialog>
      <p v-if="linkError" role="alert" class="error">{{ linkError }}</p>
      <div v-if="saving" class="panel status" role="status">正在解除关联…</div>
      <p v-else-if="!account.active" class="notice">当前 EatWhat 账号已停用，暂时无法查看手记。可联系 EatWhat 管理员，或解除关联。</p>
      <template v-else-if="report">
        <div class="segments periods" role="group" aria-label="统计周期">
          <button v-for="(label, key) in periods" :key="key" type="button" :aria-pressed="period === key"
            @click="selectPeriod(key)">{{ label }}</button>
        </div>
        <div class="picker">
          <button type="button" class="text-action" aria-label="上一期" :disabled="!previous" @click="previous && selectDate(previous.start)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>
          </button>
          <label>
            <span>{{ report.dates[index].label }}{{ report.dates[index].current ? ' · 本' + periods[period] : '' }}</span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
            <select :value="report.start" aria-label="选择统计日期" @change="selectDate(($event.target as HTMLSelectElement).value)">
              <option v-for="item in report.dates" :key="item.start" :value="item.start">{{ item.label }}{{ item.current ? ' · 本' + periods[period] : '' }}</option>
            </select>
          </label>
          <button type="button" class="text-action" aria-label="下一期" :disabled="!next" @click="next && selectDate(next.start)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
          </button>
        </div>
        <CoffeeReport v-if="report.total" :api="api" :report="report" :period="period" @reload="refresh" />
        <div v-else class="panel status">
          <img src="../assets/coffee.svg" alt="" />
          <h3>这段时间还没有咖啡记录</h3>
          <button v-if="latest" type="button" class="button button-secondary" @click="selectDate(latest.start)">查看 {{ latest.label }}</button>
          <p v-else>在 EatWhat 记下第一杯咖啡后，回来刷新即可查看。</p>
          <CoffeeCalendar v-if="period === 'month'" :start="report.start" :bars="report.bars" />
        </div>
        <p class="scope">仅统计关联账号本人记录的咖啡。未评分的手记不计入均分。</p>
      </template>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import CoffeeCalendar from '../components/coffee/CoffeeCalendar.vue';
import CoffeeReport from '../components/coffee/CoffeeReport.vue';
import type { LifeApi } from '../services/api';
import type { CoffeePeriod, CoffeeStats } from '../types';
import { today } from '../utils/time';

const props = defineProps<{ api: LifeApi }>();
const periods = { week: '周', month: '月', year: '年' };
const period = ref<CoffeePeriod>('month');
const date = ref('');
const loading = ref(true);
const saving = ref(false);
const error = ref('');
const linkError = ref('');
const code = ref('');
const confirm = ref<HTMLDialogElement>();
const stats = shallowRef<CoffeeStats>();
const account = computed(() => stats.value?.account);
const report = computed(() => stats.value?.report);
const index = computed(() => report.value?.dates.findIndex(day => day.start === report.value?.start) ?? -1);
const previous = computed(() => report.value?.dates[index.value + 1]);
const next = computed(() => report.value?.dates[index.value - 1]);
const latest = computed(() => report.value?.dates.find(day => !day.current && day.start !== report.value?.start));

function selectPeriod(unit: CoffeePeriod) {
  if (period.value === unit) return;
  period.value = unit;
  selectDate('');
}

function selectDate(start: string) {
  date.value = start;
  void refresh();
}

let version = 0;
async function refresh() {
  const request = ++version;
  loading.value = true;
  stats.value = undefined;
  error.value = linkError.value = '';
  code.value = '';
  try {
    const result = await props.api.getCoffeeStats(period.value, today(), date.value);
    if (request === version) stats.value = result;
  } catch (cause) {
    if (request === version) error.value = cause instanceof Error ? cause.message : '暂时无法查看手记。';
  } finally {
    if (request === version) loading.value = false;
  }
}

async function changeLink(link: boolean) {
  if (saving.value) return;
  confirm.value?.close();
  const request = ++version;
  linkError.value = '';
  saving.value = true;
  try {
    if (link) await props.api.linkEatWhat(code.value);
    else await props.api.unlinkEatWhat();
  } catch (cause) {
    if (request !== version) return;
    const message = cause instanceof Error ? cause.message : '请刷新后查看关联状态。';
    if (link) linkError.value = message;
    else {
      // A lost response is not evidence that the old link still exists.
      stats.value = undefined;
      error.value = message;
    }
    return;
  } finally {
    saving.value = false;
  }
  if (request === version) selectDate('');
}

// Returning from EatWhat may mean the user has revoked access there.
function resume() {
  if (!document.hidden && account.value && !saving.value) void refresh();
}
onMounted(() => {
  document.addEventListener('visibilitychange', resume);
  void refresh();
});
onBeforeUnmount(() => {
  version++;
  document.removeEventListener('visibilitychange', resume);
});
</script>

<style scoped>
.coffee {
  --quiet: var(--label-text, #60715f);
  --tint: var(--accent-soft, #e9eee2);
  --inner: clamp(14px, 4.2vw, 22px);
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  margin-bottom: 14px;
  font-variant-numeric: tabular-nums;
}
.page-heading { margin: -6px 0 0; }
.page-heading h2 { font-size: 26px; }
.text-action { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 44px; background: none; color: var(--accent); border: 0; font-size: 14px; padding: 0; }
svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
.status, .pairing { display: grid; gap: 16px; color: var(--quiet); padding: 24px var(--inner); font-size: 14px; line-height: 1.65; }
.status { min-height: 200px; justify-items: center; align-content: center; text-align: center; }
.pairing { width: min(100%, 480px); margin: 0 auto; }
.status img, .pairing img { width: 132px; height: 92px; object-fit: contain; justify-self: center; }
.pairing input { text-transform: uppercase; letter-spacing: .1em; }
h3 { margin: 0; color: var(--text); font-size: 18px; text-align: center; }
p { margin: 0; }
.account { display: flex; align-items: center; justify-content: space-between; margin: -18px 0 -7px; gap: 8px; font-size: 13px; color: var(--quiet); }
.account span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.account small { font-size: inherit; }
.account button { flex-shrink: 0; font-size: 12px; }
dialog { color: var(--text); padding: 0; border: 0; border-radius: 22px; width: min(390px, 92%); background: var(--dialog-bg, #fffefa); }
dialog::backdrop { background: #0d27385c; }
dialog section { padding: 24px 20px; }
dialog p { color: var(--quiet); font-size: 14px; line-height: 1.65; margin-block: 16px; }
.actions { display: flex; gap: 12px; }
.actions button { flex: 1; padding-inline: 8px; }
.coffee :deep(.segments) { display: flex; padding: 3px; border-radius: 13px; background: var(--tint); }
.coffee :deep(.segments button) { flex: 1; border-radius: 10px; min-height: 38px; padding: 0 4px; color: var(--quiet); background: transparent; border: 0; font-size: 14px; white-space: nowrap; }
.coffee :deep(.segments button[aria-pressed=true]) { background: var(--field-bg, white); color: var(--accent); font-weight: 650; box-shadow: 0 1px 4px #14392916; }
.coffee .periods button[aria-pressed=true] { background: var(--accent); color: white; }
.picker, .picker label { display: flex; justify-content: center; align-items: center; }
.picker { justify-content: space-between; margin: -7px 0; }
.picker label { position: relative; gap: 4px; font-size: 15px; font-weight: 600; text-align: center; min-height: 44px; }
.picker select { font-size: 16px; position: absolute; inset: 0; width: 100%; opacity: 0; cursor: pointer; }
.picker label:focus-within { outline: 2px solid var(--accent); border-radius: 6px; }
.picker button { flex: 0 0 44px; }
.picker button:disabled { opacity: .3; }
.scope { color: var(--quiet); font-size: 12px; line-height: 1.6; }
@media (max-width: 370px) {
  .picker label { font-size: 12px; }
  .picker { margin-inline: -8px; }
}
</style>
