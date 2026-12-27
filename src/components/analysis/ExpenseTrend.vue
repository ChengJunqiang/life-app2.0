<template>
  <section class="panel trend" aria-labelledby="trend-title">
    <header>
      <h3 id="trend-title">支出趋势</h3>
      <div class="segments" role="group" aria-label="趋势粒度">
        <button v-for="key in units" :key="key" type="button" :aria-pressed="unit === key" @click="unit = key">{{ key }}</button>
      </div>
    </header>
    <button v-if="peak.cents" type="button" class="peak" @click="select(peak)">
      <span>{{ label(peak) }} 支出最高</span>
      <strong>{{ money(peak.cents) }} ›</strong>
    </button>
    <p v-else class="zero">本期支出金额为零</p>
    <div class="plot">
      <div class="axis" aria-hidden="true">
        <span>{{ tick(max) }}</span><span>{{ tick(max / 2) }}</span><span>0</span>
      </div>
      <div ref="chart" class="chart" :class="{ multiYear }" :aria-label="`按${unit}统计支出，单位为元`" role="group">
        <button v-for="bucket in buckets" :key="bucket.start" type="button" class="column"
          :aria-label="`${label(bucket)}，${money(bucket.cents)}，${bucket.rows.length} 笔`"
          :disabled="!bucket.rows.length" @click="select(bucket)">
          <span class="bar" :class="{ highest: bucket === peak }" :style="{ height: bucket.cents ? Math.max(1, bucket.cents / max * 100) + '%' : '0' }"></span>
          <span class="tick">
            {{ unit === '月' ? Number(bucket.start.slice(5, 7)) + '月' : bucket.start.slice(5).replace('-', '/') }}
            <span v-if="multiYear">{{ bucket.start.slice(0, 4) }}</span>
          </span>
        </button>
      </div>
    </div>
    <p class="hint"><span v-if="scrollable">左右滑动查看更多，</span>点按柱形查看明细</p>
    <slot />
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { money, trend, type ExpenseGroup, type ExpenseRow, type ReportPeriod, type TrendBucket, type TrendUnit } from '../../utils/expenseReport';

const props = defineProps<{ rows: ExpenseRow[]; period: ReportPeriod }>();
const emit = defineEmits<{ select: [group: ExpenseGroup] }>();
const units = ['日', '周', '月'] as const;
const unit = ref<TrendUnit>(props.period.days <= 31 ? '日' : props.period.days <= 100 ? '周' : '月');
const buckets = computed(() => trend(props.rows, props.period.range, unit.value));
const multiYear = computed(() => props.period.range[0].slice(0, 4) !== props.period.range[1].slice(0, 4));
const peak = computed(() => buckets.value.reduce((best, next) => next.cents > best.cents ? next : best));
const max = computed(() => {
  const value = peak.value.cents || 100;
  const scale = Math.max(2, Math.pow(10, Math.floor(Math.log10(value))));
  return Math.ceil(value / scale) * scale;
});
const chart = ref<HTMLDivElement>();
const scrollable = ref(false);
let resize: ResizeObserver | undefined;

function tick(cents: number) {
  return cents >= 1_000_000 ? cents / 1_000_000 + '万' : String(Math.round(cents) / 100);
}
function label(bucket: TrendBucket) {
  const short = (date: string) => multiYear.value ? date : date.slice(5).replace('-', '/');
  if (unit.value === '月') return bucket.start.slice(0, 7);
  return bucket.start === bucket.end ? short(bucket.start) : short(bucket.start) + ' 至 ' + short(bucket.end);
}
function select(bucket: TrendBucket) {
  const name = bucket.start === bucket.end ? bucket.start : bucket.start + ' 至 ' + bucket.end;
  emit('select', { name, rows: bucket.rows, cents: bucket.cents });
}
// Fit whole, tappable columns and keep the highest expense in view on first display.
function layout() {
  const el = chart.value;
  if (!el?.clientWidth) return;
  const slots = Math.max(1, Math.floor(el.clientWidth / 40));
  el.style.setProperty('--column-width', 100 / slots + '%');
  scrollable.value = buckets.value.length > slots;
  const first = Math.max(0, buckets.value.indexOf(peak.value) - Math.floor(slots / 2));
  el.scrollLeft = first * el.clientWidth / slots;
}
watch(unit, layout, { flush: 'post' });
onMounted(() => {
  layout();
  if (window.ResizeObserver && chart.value) {
    resize = new ResizeObserver(layout);
    resize.observe(chart.value);
  }
});
onBeforeUnmount(() => resize?.disconnect());
</script>

<style scoped>
.trend { padding: var(--inner); }
header, .peak { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
h3 { margin: 0; font-size: 18px; }
.segments { min-width: 138px; }
.peak, .zero { margin: 10px 0; font-size: 13px; color: var(--quiet); }
.peak { width: 100%; min-height: 44px; border: 0; background: none; padding: 0; text-align: left; }
.peak strong { text-align: right; color: var(--highlight); font-size: 15px; }
.plot { display: flex; gap: 8px; padding-top: 6px; --plot-height: 142px; }
.axis { display: flex; flex-direction: column; justify-content: space-between; text-align: right; white-space: nowrap; margin-top: -6px; height: calc(var(--plot-height) + 12px); font-size: 11px; line-height: 12px; color: var(--quiet); }
.chart {
  display: flex;
  width: 100%;
  overflow-x: auto;
  scroll-snap-type: x proximity;
  overscroll-behavior-inline: contain;
  padding-bottom: 30px;
  background: linear-gradient(to bottom, var(--line) 1px, transparent 1px) 0 0 / 100% calc(var(--plot-height) / 2) repeat-y;
}
.multiYear { padding-bottom: 46px; }
.column { position: relative; display: flex; align-items: flex-end; justify-content: center; height: var(--plot-height); flex: 1 0 var(--column-width, 40px); border: 0; padding: 0; background: transparent; scroll-snap-align: start; color: var(--quiet); }
.column:focus-visible { outline-offset: -2px; }
.column:disabled { opacity: 1; }
.bar { display: block; width: min(55%, 38px); background: var(--overview-income, #83b5a0); border-radius: 6px 6px 0 0; }
.highest, .column:active .bar { background: var(--highlight); }
.tick { position: absolute; top: calc(100% + 8px); white-space: nowrap; font-size: 11px; }
.tick span { display: block; margin-top: 2px; }
.hint { margin: 10px 0 4px; font-size: 12px; color: var(--quiet); line-height: 1.7; text-align: center; }
.hint:not(:last-child) { margin-bottom: 16px; }
</style>
