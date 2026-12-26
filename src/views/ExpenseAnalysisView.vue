<template>
  <section class="analysis" aria-labelledby="analysis-title">
    <header class="page-heading">
      <h2 id="analysis-title">财务分析</h2>
      <button type="button" class="refresh" :disabled="loading" @click="refresh">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10a8 8 0 1 0-1 6M20 4v6h-6"/></svg>
        刷新
      </button>
    </header>

    <div class="segments periods" role="group" aria-label="报告周期">
      <button v-for="key in presets" :key="key" type="button" :aria-pressed="!editing && preset === key" @click="select(key)">{{ key }}</button>
      <button type="button" :aria-pressed="editing || !preset" :aria-expanded="editing" @click="toggleDates">自定义</button>
    </div>
    <form v-if="editing" class="panel custom" @submit.prevent="applyDates">
      <label class="field">开始日期<input v-model="draft[0]" type="date" :max="maxDate" required /></label>
      <label class="field">结束日期<input v-model="draft[1]" type="date" :max="maxDate" required /></label>
      <p v-if="dateError" role="alert" class="error">{{ dateError }}</p>
      <button type="button" class="button button-secondary" @click="editing = false">取消</button>
      <button type="submit" class="button button-primary">应用日期</button>
    </form>

    <div v-if="loading" class="panel status" role="status">正在汇总支出…</div>
    <div v-else-if="error" class="panel status" role="alert">
      <p class="error">{{ error }}</p>
      <button type="button" class="button button-secondary" @click="refresh">重新加载</button>
    </div>
    <template v-else-if="report">
      <div v-if="!report.rows.length" class="panel status">
        <span>{{ rangeText }}</span>
        <h3>这段时间没有支出记录</h3>
        <button type="button" class="button button-secondary" @click="emit('openItems')">前往账目明细</button>
      </div>
      <template v-else-if="summary && summary.largest">
        <section class="overview" aria-label="支出概览">
          <div class="overview-heading"><h3>总支出</h3><span>{{ rangeText }}</span></div>
          <strong class="total">{{ money(summary.total) }}</strong>
          <details class="comparison">
            <summary>
              较{{ period.comparison }}
              <b v-if="difference === 0">持平</b>
              <b v-else-if="!report.previousTotal">新增 {{ money(summary.total) }}</b>
              <b v-else>{{ difference > 0 ? '上升' : '下降' }} {{ percent(Math.abs(difference), report.previousTotal) }}</b>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
            </summary>
            <p>{{ period.previousRange.join(' 至 ') }} 支出 {{ money(report.previousTotal) }}</p>
          </details>
          <dl>
            <div><dt>日均支出</dt><dd>{{ money(summary.daily) }}</dd></div>
            <div><dt>单笔均额</dt><dd>{{ money(summary.average) }}</dd></div>
            <div><dt>最大单笔</dt><dd>{{ money(summary.largest.cents) }}</dd></div>
          </dl>
          <p class="count">{{ period.days }} 天中有 {{ summary.activeDays }} 天支出，共 {{ report.rows.length }} 笔</p>
        </section>

        <ExpenseBreakdown :rows="report.rows" :total="summary.total" @select="showDetails" />
        <ExpenseTrend :rows="report.rows" :period="period" @select="showDetails">
          <div v-if="period.days >= 7 && summary.total" class="habits">
            <div>周一至周五日均<b>{{ money(summary.weekdayDaily) }}</b></div>
            <div>周末日均<b>{{ money(summary.weekendDaily) }}</b></div>
          </div>
        </ExpenseTrend>
        <div ref="allDetails">
          <button type="button" class="largest" @click="showDetails({ name: '最大单笔支出', rows: [summary.largest], cents: summary.largest.cents })">
            <span>最大单笔 · {{ summary.largest.date }}</span>
            <strong>{{ summary.largest.item }}</strong>
            <b>{{ money(summary.largest.cents) }} ›</b>
          </button>
          <ExpenseDetails :rows="report.rows" :total="summary.total" @turn="allDetails?.scrollIntoView()" />
        </div>
        <dialog ref="sheet" class="sheet" aria-label="筛选后的支出明细" @close="selection = undefined" @click.self="sheet?.close()">
          <div v-if="selection">
            <header>
              <button type="button" @click="showAll">查看全部</button>
              <button type="button" aria-label="关闭明细" autofocus @click="sheet?.close()">关闭</button>
            </header>
            <ExpenseDetails :rows="selection.rows" :name="selection.name" :total="summary.total" @turn="sheet?.scrollTo(0, 0)" />
          </div>
        </dialog>
      </template>
    </template>
    <p class="note">仅统计所选日期内本人的支出，不含收入、转账及标记为“不计入”的支出。日均支出按自然日计算。</p>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import ExpenseBreakdown from '../components/analysis/ExpenseBreakdown.vue';
import ExpenseDetails from '../components/analysis/ExpenseDetails.vue';
import ExpenseTrend from '../components/analysis/ExpenseTrend.vue';
import type { LifeApi } from '../services/api';
import { loadExpenses } from '../services/expenseAnalysis';
import { money, percent, periodFor, summarize, type ExpenseGroup, type Preset } from '../utils/expenseReport';
import { today } from '../utils/time';

const props = defineProps<{ api: LifeApi; userId: number; active: boolean }>();
const emit = defineEmits<{ openItems: [] }>();
const presets = ['本月', '上月', '近30天', '今年'] as const;
const preset = ref<Preset>('本月');
const period = shallowRef(periodFor('本月'));
const rangeText = computed(() => period.value.range.join(' 至 '));
const editing = ref(false);
const draft = ref<[string, string]>([...period.value.range]);
const maxDate = ref(today());
const dateError = ref('');
const loading = ref(false);
const error = ref('');
const report = shallowRef<Awaited<ReturnType<typeof loadExpenses>>>();
const summary = computed(() => report.value && summarize(report.value.rows, period.value));
const difference = computed(() => (summary.value?.total ?? 0) - (report.value?.previousTotal ?? 0));
const allDetails = ref<HTMLElement>();
const sheet = ref<HTMLDialogElement>();
const selection = shallowRef<ExpenseGroup>();

function toggleDates() {
  draft.value = [...period.value.range];
  maxDate.value = today();
  dateError.value = '';
  editing.value = !editing.value;
}

function applyDates() {
  try {
    if (draft.value.some(date => date > today())) throw new Error('请选择今天或更早的日期。');
    select('', draft.value);
  } catch (cause) {
    dateError.value = cause instanceof Error ? cause.message : '请选择有效日期。';
  }
}

function select(key: Preset, range?: [string, string]) {
  period.value = periodFor(key, range);
  preset.value = key;
  editing.value = false;
}

function refresh() {
  select(preset.value, period.value.range);
}

async function showDetails(group: ExpenseGroup) {
  selection.value = group;
  await nextTick();
  sheet.value?.showModal();
  sheet.value?.scrollTo(0, 0);
}

function showAll() {
  sheet.value?.close();
  allDetails.value?.scrollIntoView();
}

// Re-entering the tab must include ledger edits and recheck the current account.
watch(() => props.active, active => {
  if (active) refresh();
  else editing.value = false;
});
watch([() => props.active, () => props.api, () => props.userId, period], async ([active, api, userId, selected], _, onCleanup) => {
  let current = true;
  onCleanup(() => { current = false; });
  sheet.value?.close();
  selection.value = undefined;
  report.value = undefined;
  error.value = '';
  loading.value = active;
  if (!active) return;
  try {
    const result = await loadExpenses(api, userId, selected.range, selected.previousRange, () => current);
    if (current) report.value = result;
  } catch (cause) {
    if (current) error.value = cause instanceof Error ? cause.message : '无法读取支出，请稍后重试。';
  } finally {
    if (current) loading.value = false;
  }
}, { immediate: true });
</script>

<style scoped>
.analysis {
  --quiet: var(--label-text, #60715f);
  --tint: var(--accent-soft, #edf1e8);
  --highlight: var(--secondary-text, #24634f);
  --inner: clamp(14px, 4.2vw, 22px);
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  font-variant-numeric: tabular-nums;
}
.page-heading { margin: -5px 0 -4px; }
.page-heading h2 { font-size: 26px; }
.refresh { display: flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 4px 0 14px; color: var(--accent); font-size: 14px; border: 0; background: none; }
svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
.analysis :deep(.segments) { display: flex; padding: 3px; border-radius: 13px; background: var(--tint); }
.analysis :deep(.segments button) { flex: 1; border-radius: 10px; min-height: 38px; padding: 0 4px; color: var(--quiet); background: transparent; border: 0; font-size: 13px; white-space: nowrap; }
.analysis :deep(.segments button[aria-pressed=true]) { background: var(--field-bg, white); color: var(--highlight); font-weight: 650; box-shadow: 0 1px 4px #14392916; }
.periods { background: var(--surface-muted, #e7ebdf); }
.analysis .periods button[aria-pressed=true] { background: var(--accent); color: white; }
.custom { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); padding: var(--inner); gap: 14px 10px; }
.custom .error { grid-column: 1 / -1; }
.custom input { display: block; -webkit-appearance: none; appearance: none; padding-inline: 7px; }
.custom input::-webkit-date-and-time-value { min-width: 0; text-align: left; }
.status { display: grid; justify-items: center; text-align: center; align-content: center; gap: 16px; padding: 22px; min-height: 200px; font-size: 14px; color: var(--quiet); }
.status h3 { margin: 0; color: var(--text); }
.overview {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  border-radius: var(--panel-radius, 22px);
  padding: 20px;
  color: var(--overview-text, #fffef8);
  background: var(--overview-bg, linear-gradient(115deg, #1e5246, #28715a));
  box-shadow: var(--overview-shadow, 0 8px 22px #214f3b16);
  border: 1px solid var(--glass-edge, transparent);
}
.overview::before {
  content: "";
  z-index: -1;
  position: absolute;
  width: 56%;
  aspect-ratio: 1;
  right: -22%;
  top: -33%;
  border-radius: 50%;
  border: 1px solid currentColor;
  box-shadow: 0 0 0 17px transparent, 0 0 0 18px currentColor, 0 0 0 36px transparent, 0 0 0 37px currentColor;
  opacity: .06;
}
.overview-heading { display: flex; align-items: center; justify-content: space-between; gap: 6px; color: var(--overview-muted, #e1efe6); font-size: 12px; }
.overview h3 { margin: 0; font-size: 14px; font-weight: 500; }
.total { display: block; line-height: 1.15; margin-top: 10px; font-size: clamp(30px, 8.8vw, 39px); font-weight: 650; letter-spacing: -.035em; overflow-wrap: anywhere; }
.comparison { font-size: 13px; }
.comparison summary { display: flex; align-items: center; width: fit-content; min-height: 40px; gap: 6px; list-style: none; cursor: pointer; color: var(--overview-muted, #e1efe6); }
.comparison summary::-webkit-details-marker { display: none; }
.comparison svg { width: 15px; }
.comparison[open] svg { transform: rotate(180deg); }
.comparison b { color: var(--overview-text, #fff); }
.comparison p { margin: 0 0 8px; font-size: 12px; line-height: 1.6; }
.overview dl { display: flex; flex-wrap: wrap; gap: 12px 8px; margin: 5px 0 0; padding-top: 15px; border-top: 1px solid var(--overview-divider, #ffffff40); }
.overview dl div { flex: 1; min-width: max-content; }
.overview dt, .count { font-size: 12px; color: var(--overview-muted, #dbebdf); }
.overview dd { font-size: clamp(14px, 4vw, 18px); font-weight: 600; margin: 6px 0 0; white-space: nowrap; }
.count { margin: 14px 0 0; }
.largest { display: grid; width: 100%; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 6px 14px; color: var(--text); text-align: left; padding: 2px 4px 16px; border: 0; background: none; }
.largest span { grid-column: 1 / -1; font-size: 12px; color: var(--quiet); }
.largest strong { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 15px; }
.largest b { font-size: 16px; color: var(--highlight); }
.sheet {
  margin: auto auto 0;
  padding: 0;
  width: min(760px, 100%);
  max-width: 100%;
  max-height: 82vh;
  max-height: 82dvh;
  background: var(--dialog-bg, #fffefa);
  color: var(--text);
  border: 0;
  border-radius: 24px 24px 0 0;
  overscroll-behavior: contain;
}
.sheet::backdrop { background: rgba(18, 35, 29, .4); }
.sheet > div { padding: 0 max(0px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom)) max(0px, env(safe-area-inset-left)); }
.sheet header { position: sticky; z-index: 1; top: 0; display: flex; justify-content: space-between; padding: 6px var(--inner); background: var(--dialog-bg, #fffefa); border-bottom: 1px solid var(--line); }
.sheet header button { min-height: 44px; min-width: 44px; padding: 0; font-size: 14px; font-weight: 600; color: var(--highlight); border: none; background: none; }
.sheet .expenses { background: transparent; border: none; box-shadow: none; }
.habits { display: grid; grid-template-columns: 1fr 1fr; background: var(--tint); padding: 14px; border-radius: 13px; font-size: 12px; color: var(--quiet); }
.habits div + div { border-left: 1px solid var(--line); padding-left: 16px; }
.habits b { display: block; font-size: 16px; margin-top: 6px; color: var(--highlight); overflow-wrap: anywhere; }
.note { margin: 0; font-size: 12px; color: var(--quiet); line-height: 1.65; }
@media (max-width: 365px) {
  .overview { padding: 16px 14px; }
  .periods button { font-size: 12px; }
  .overview-heading { font-size: 11px; }
  .custom { grid-template-columns: 1fr; }
}
</style>
