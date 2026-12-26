<template>
  <section class="panel expenses" :aria-label="name">
    <header>
      <div>
        <h3>{{ name }}</h3>
        <p>{{ rows.length }} 笔 · {{ money(subtotal) }}</p>
      </div>
      <label>
        <select v-model="sort" aria-label="明细排序">
          <option value="amount">金额最高</option>
          <option value="date">日期最新</option>
        </select>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 6 5 5 5-5" /></svg>
      </label>
    </header>
    <ol>
      <li v-for="row in visible" :key="row.id">
        <div>
          <strong>{{ row.item }}</strong>
          <span>{{ row.date }} · {{ row.category }} · {{ row.payment }}</span>
        </div>
        <div class="amount">
          <strong>{{ money(row.cents) }}</strong>
          <span v-if="total">占总支出 {{ percent(row.cents, total) }}</span>
        </div>
      </li>
    </ol>
    <nav v-if="pages > 1" aria-label="支出明细分页">
      <button type="button" class="button button-secondary" :disabled="page <= 1" @click="page--">上一页</button>
      <label>
        <select v-model="page" aria-label="明细页码">
          <option v-for="number in pages" :key="number" :value="number">{{ number }} / {{ pages }}</option>
        </select>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 6 5 5 5-5" /></svg>
      </label>
      <button type="button" class="button button-secondary" :disabled="page >= pages" @click="page++">下一页</button>
    </nav>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { money, percent, sum, type ExpenseRow } from '../../utils/expenseReport';

const props = withDefaults(defineProps<{ rows: ExpenseRow[]; total: number; name?: string }>(), { name: '支出明细' });
const emit = defineEmits<{ turn: [] }>();
const sort = ref<'amount' | 'date'>('amount');
const page = ref(1);
const pageSize = 10;
const pages = computed(() => Math.ceil(props.rows.length / pageSize));
const subtotal = computed(() => sum(props.rows));
// The API and every filtered group preserve reverse date order.
const sorted = computed(() => sort.value === 'date' ? props.rows : [...props.rows].sort((a, b) => b.cents - a.cents));
const visible = computed(() => sorted.value.slice((page.value - 1) * pageSize, page.value * pageSize));
watch([sort, () => props.rows], () => { page.value = 1; });
watch(page, () => emit('turn'), { flush: 'post' });
</script>

<style scoped>
.expenses { padding: var(--inner); }
header, nav, li { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
header { margin-bottom: 14px; }
h3 { margin: 0; font-size: 18px; }
header p { margin: 5px 0 0; font-size: 13px; color: var(--quiet); }
label { display: flex; position: relative; color: var(--highlight); }
select { -webkit-appearance: none; appearance: none; min-height: 44px; background: var(--tint); border-radius: 12px; padding: 0 31px 0 13px; border: none; font-size: 13px; color: inherit; }
label svg { position: absolute; right: 10px; top: calc(50% - 7px); width: 14px; fill: none; stroke: currentColor; stroke-width: 1.6; pointer-events: none; }
ol { list-style: none; margin: 0; padding: 0; }
li { border-top: 1px solid var(--line); padding: 14px 0; align-items: baseline; overflow-wrap: anywhere; }
li:last-child { padding-bottom: 4px; }
li div { min-width: 0; }
li strong { display: block; font-size: 15px; }
li span { display: block; margin-top: 6px; line-height: 1.55; color: var(--quiet); font-size: 12px; }
.amount { text-align: right; flex-shrink: 0; max-width: 46%; }
.amount strong { font-size: 16px; }
nav { border-top: 1px solid var(--line); padding-top: 14px; margin-top: 10px; font-size: 13px; color: var(--quiet); }
nav .button { padding-inline: 13px; }
nav select { background: transparent; padding: 0 23px 0 4px; text-align: center; }
nav label svg { right: 4px; }
@media (max-width: 365px) {
  li span { font-size: 11px; }
  li strong, .amount strong { font-size: 14px; }
}
</style>
