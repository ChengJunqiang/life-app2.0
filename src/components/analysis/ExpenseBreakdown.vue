<template>
  <section class="panel breakdown" aria-labelledby="breakdown-title">
    <header>
      <h3 id="breakdown-title">支出去向 <small>共 {{ groups.length }} 项</small></h3>
      <button type="button" class="mode" :aria-expanded="expanded" @click="toggleMode">
        {{ expanded ? '返回图表' : '全部排行' }} <span aria-hidden="true">{{ expanded ? '↑' : '→' }}</span>
      </button>
    </header>
    <div class="segments" role="group" aria-label="分析维度">
      <button v-for="(label, key) in dimensions" :key="key" type="button" :aria-pressed="field === key" @click="field = key">{{ label }}</button>
    </div>
    <div v-if="!expanded && total" class="highlight">
      <div class="ring" aria-hidden="true">
        <svg viewBox="0 0 120 120">
          <circle v-for="(slice, index) in slices" :key="index" cx="60" cy="60" r="50"
            :stroke="palette[index]" :stroke-dashoffset="slice.offset" :stroke-dasharray="slice.arc"
            @click="pick(slice)" />
        </svg>
        <div><strong>{{ percent(leader.cents, total) }}</strong>占总支出</div>
      </div>
      <button class="leader" type="button" @click="emit('select', leader)">
        <span>支出最多的{{ dimensions[field] }}</span>
        <strong>{{ leader.name }}</strong>
        <b>{{ money(leader.cents) }}</b>
        <span>{{ leader.rows.length }} 笔 · <span class="average">笔均 {{ money(leader.cents / leader.rows.length) }}</span></span>
      </button>
    </div>
    <p v-if="!total" class="zero">支出金额为零，暂无占比。</p>
    <ol>
      <li v-for="(group, index) in visible" :key="index">
        <button type="button" class="rank" @click="pick(group)">
          <span v-if="expanded" class="position">{{ index + 1 }}</span>
          <span v-else class="dot" :style="{ background: palette[index] }"></span>
          <span class="name">{{ group.name }}</span>
          <span class="number">{{ group.count }} 笔</span>
          <strong>{{ money(group.cents) }}</strong>
          <span class="share">{{ percent(group.cents, total) }}</span>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg>
        </button>
      </li>
    </ol>
    <button v-if="expanded && groups.length > limit" type="button" class="button button-secondary more" @click="limit += 20">
      继续查看（还剩 {{ groups.length - limit }} 项）
    </button>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { groupExpenses, money, percent, sum, type Dimension, type ExpenseGroup, type ExpenseRow } from '../../utils/expenseReport';

const props = defineProps<{ rows: ExpenseRow[]; total: number }>();
const emit = defineEmits<{ select: [group: ExpenseGroup] }>();
const dimensions = { category: '分类', payment: '支付方式', item: '交易项目' };
const palette = ['#258675', '#d89440', '#6387bf', '#b77992', '#90ab60', '#a4b5b3'];
const field = ref<Dimension>('category');
const expanded = ref(false);
const limit = ref(20);
const groups = computed(() => groupExpenses(props.rows, field.value));
const leader = computed(() => groups.value[0]);
type Part = { name: string; cents: number; count: number; group: ExpenseGroup | null };
function entry(group: ExpenseGroup): Part {
  return { name: group.name, cents: group.cents, count: group.rows.length, group };
}
const slices = computed(() => {
  const parts = groups.value.slice(0, palette.length).map(entry);
  if (groups.value.length > palette.length) {
    const rest = groups.value.slice(palette.length - 1);
    parts[parts.length - 1] = {
      name: `其余 ${rest.length} 项`, cents: sum(rest), count: rest.reduce((n, g) => n + g.rows.length, 0), group: null,
    };
  }
  const circumference = 100 * Math.PI;
  let consumed = 0;
  return parts.map(part => {
    const length = props.total ? part.cents / props.total * circumference : 0;
    const gap = part.cents === props.total ? 0 : Math.min(2.6, length / 3);
    const offset = -consumed;
    consumed += length;
    return { ...part, offset, arc: `${length - gap} ${circumference}` };
  });
});
const visible = computed(() => expanded.value
  ? groups.value.slice(0, limit.value).map(entry)
  : slices.value);

function toggleMode() {
  expanded.value = !expanded.value;
  limit.value = 20;
}
function pick(part: Part) {
  if (part.group) emit('select', part.group);
  else toggleMode();
}
watch(field, () => { limit.value = 20; });
</script>

<style scoped>
.breakdown { padding: 10px var(--inner) 8px; }
header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
h3 { margin: 0; font-size: 18px; }
h3 small { margin-left: 5px; font-size: 12px; color: var(--quiet); font-weight: 400; }
.rank, .leader, .mode { background: none; border: 0; padding: 0; color: inherit; }
.mode { min-height: 44px; color: var(--highlight); font-size: 13px; font-weight: 600; }
.mode span { margin-left: 3px; }
.highlight { display: grid; grid-template-columns: 43% minmax(0, 1fr); gap: 6%; align-items: center; margin: 16px 0; }
.ring { position: relative; width: 100%; max-width: 164px; justify-self: center; }
.ring svg { width: 100%; display: block; transform: rotate(-90deg); }
.ring circle { fill: none; stroke-width: 16; cursor: pointer; }
.ring div { position: absolute; inset: 0; display: grid; place-content: center; gap: 3px; pointer-events: none; font-size: 11px; color: var(--quiet); text-align: center; }
.ring strong { color: var(--text); font-size: clamp(16px, 5vw, 23px); letter-spacing: -.035em; }
.leader { text-align: left; display: grid; gap: 6px; overflow-wrap: anywhere; }
.leader span, .zero { font-size: 12px; line-height: 1.5; color: var(--quiet); }
.leader strong { font-size: 16px; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.leader b { font-size: clamp(16px, 5vw, 24px); color: var(--highlight); }
.average { display: inline-block; }
ol { list-style: none; margin: 8px 0 0; padding: 0; }
li { border-top: 1px solid var(--line); }
.rank {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto 12px;
  align-items: center;
  gap: 4px 9px;
  font-size: 14px;
  width: 100%;
  min-height: 49px;
  padding: 10px 0;
  text-align: right;
  overflow-wrap: anywhere;
}
.rank:active { background: var(--tint); }
.dot, .position { grid-row: 1 / 3; }
.dot { height: 9px; width: 9px; border-radius: 50%; }
.name, .number { text-align: left; }
.name { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.number, .share, .position { color: var(--quiet); font-size: 12px; }
.number { grid-area: 2 / 2; }
.share { grid-area: 2 / 3; }
.position { min-width: 16px; text-align: left; }
.rank svg { grid-area: 1 / 4 / 3; width: 13px; fill: none; stroke: var(--muted); stroke-width: 1.6; }
button.more { width: 100%; margin: 8px 0; }
@media (max-width: 370px) {
  .rank { gap: 4px 6px; font-size: 13px; }
  .number, .share { font-size: 11px; }
}
</style>
