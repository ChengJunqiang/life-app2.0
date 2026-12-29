<template>
  <section class="overview panel" aria-label="咖啡概览">
    <div class="summary">
      <div>
        <h3><strong>{{ report.total }}</strong> 杯 <span>共 {{ report.days }} 天</span></h3>
        <div class="sources"><span>自制 {{ report.primary }}</span><span>外购 {{ report.total - report.primary }}</span></div>
        <p v-if="report.average !== null" class="average">
          <b>★</b> 均分 {{ report.average.toFixed(1) }} <small>已评 {{ report.rated }} 杯</small>
        </p>
        <p v-else>还没有评分</p>
      </div>
      <img src="../../assets/coffee.svg" alt="" />
    </div>
    <CoffeeCalendar v-if="period === 'month'" :start="report.start" :bars="report.bars" />
    <template v-else>
      <div class="heading">
        <b>{{ period === 'year' ? '每月' : '每日' }}杯数</b>
        <span>{{ caption }}</span>
      </div>
      <div class="chart" :style="{ '--columns': report.bars.length }">
        <div v-for="(bar, i) in report.bars" :key="bar.label" class="column" :class="{ current: i === selected }" aria-hidden="true">
          <div class="stack">
            <div class="shop" :style="{ height: bar.secondary / peak * 100 + '%' }"></div>
            <div class="home" :style="{ height: bar.primary / peak * 100 + '%' }"></div>
          </div>
          <span>{{ bar.tick }}</span>
        </div>
        <input v-model.number="selected" type="range" min="0" :max="report.bars.length - 1" :aria-valuetext="caption"
          :aria-label="(period === 'year' ? '按月' : '按日') + '查看杯数'" />
      </div>
    </template>
    <div v-if="report.frequent || report.best" class="highlights">
      <p v-if="report.frequent">最常喝 <b>{{ report.frequent.name }}</b> {{ report.frequent.count }} 杯</p>
      <p v-if="report.best">均分最高 <b>{{ report.best.name }}</b> {{ report.best.average?.toFixed(1) }} 星</p>
    </div>
  </section>

  <section class="panel" aria-labelledby="ranking">
    <header class="heading">
      <h3 id="ranking">咖啡偏好</h3>
      <div class="segments" role="group" aria-label="排行排序">
        <button type="button" :aria-pressed="!byRating" @click="byRating = false">按杯数</button>
        <button type="button" :aria-pressed="byRating" @click="byRating = true">按均分</button>
      </div>
    </header>
    <p v-if="!ranks.length" class="hint">在 EatWhat 给咖啡评分后即可查看均分排行。</p>
    <ol v-else>
      <li v-for="row in allRanks ? ranks : ranks.slice(0, 5)" :key="row.name">
        <div class="rank">
          <b>{{ row.name }}</b>
          <template v-if="byRating">
            <small>已评 {{ row.rated }} 杯</small>
            <strong>★ {{ row.average?.toFixed(1) }}</strong>
          </template>
          <template v-else>
            <small>{{ row.count }} 杯</small>
            <span>{{ percent(row.count) }}</span>
          </template>
        </div>
        <div class="track" aria-hidden="true">
          <div :class="{ shop: byRating }" :style="{ width: (byRating ? Number(row.average) / 5 : row.count / report.total) * 100 + '%' }"></div>
        </div>
      </li>
    </ol>
    <button v-if="ranks.length > 5" type="button" class="more" :aria-expanded="allRanks" @click="allRanks = !allRanks">
      {{ allRanks ? '收起' : '查看全部 ' + ranks.length + ' 款' }}
    </button>
  </section>

  <section class="panel" aria-labelledby="reviews">
    <header class="heading">
      <h3 id="reviews">高分回顾</h3>
      <span>4 星及以上 · {{ report.notes.length }} 杯</span>
    </header>
    <p v-if="!report.notes.length" class="hint">4 星或 5 星的咖啡会出现在这里。</p>
    <template v-else>
      <div v-if="report.tags.length" class="tags" role="group" aria-label="按风味筛选">
        <button v-for="tag in allTags ? report.tags : report.tags.slice(0, 6)" :key="tag.word" type="button"
          :aria-pressed="selectedTag === tag.word" @click="filterTag(tag.word)">
          <span>{{ tag.word }}</span> <small>{{ tag.ids.length }}</small>
        </button>
        <button v-if="report.tags.length > 6" type="button" class="more" :aria-expanded="allTags" @click="toggleTags">
          {{ allTags ? '收起' : '全部 ' + report.tags.length + ' 种风味' }}
        </button>
      </div>
      <button v-for="note in allNotes ? notes : notes.slice(0, 3)" :key="note.id" type="button" class="note" @click="opening = note.id">
        <span class="line"><b>{{ note.name }}</b><span class="stars" :aria-label="note.rating + ' 星'">{{ '★'.repeat(note.rating) }}</span></span>
        <span class="snippet">{{ note.summary }}</span>
        <small>{{ note.at.slice(5, 10).replace('-', '/') }}</small>
        <span class="arrow" aria-hidden="true">›</span>
      </button>
      <button v-if="notes.length > 3" type="button" class="more" :aria-expanded="allNotes" @click="allNotes = !allNotes">
        {{ allNotes ? '收起' : '查看全部 ' + notes.length + ' 杯' }}
      </button>
    </template>
  </section>
  <CoffeeDetail v-if="opening" :api="api" :id="opening" @close="opening = undefined" @reload="emit('reload')" />
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type { CoffeePeriod, CoffeeReport } from '../../types';
import type { LifeApi } from '../../services/api';
import CoffeeCalendar from './CoffeeCalendar.vue';
import CoffeeDetail from './CoffeeDetail.vue';

const props = defineProps<{ api: LifeApi; report: CoffeeReport; period: CoffeePeriod }>();
const emit = defineEmits<{ reload: [] }>();
const totals = computed(() => props.report.bars.map(bar => bar.total));
const peak = computed(() => Math.max(1, ...totals.value));
const selected = ref(Math.max(0, totals.value.lastIndexOf(peak.value)));
const caption = computed(() => {
  const bar = props.report.bars[selected.value];
  return bar.label + ' ' + bar.total + ' 杯 · 自制 ' + bar.primary + ' 外购 ' + bar.secondary;
});
const byRating = ref(false);
const allRanks = ref(false);
const ranks = computed(() => byRating.value ? props.report.byRating : props.report.byCount);
const selectedTag = ref('');
const allTags = ref(false);
const allNotes = ref(false);
const opening = ref<number>();
const notes = computed(() => {
  const tag = props.report.tags.find(row => row.word === selectedTag.value);
  if (!tag) return props.report.notes;
  const ids = new Set(tag.ids);
  return props.report.notes.filter(note => ids.has(note.id));
});

function filterTag(word: string) {
  selectedTag.value = selectedTag.value === word ? '' : word;
  allNotes.value = false;
}

function toggleTags() {
  allTags.value = !allTags.value;
  if (!allTags.value && !props.report.tags.slice(0, 6).some(row => row.word === selectedTag.value)) filterTag('');
}

function percent(count: number) {
  const share = count / props.report.total * 100;
  if (share < 1) return '<1%';
  return share > 99 && count < props.report.total ? '>99%' : Math.round(share) + '%';
}
</script>

<style scoped>
.panel {
  --gold: #dd8747;
  --orange: #a45c19;
  padding: var(--inner);
  font-size: 14px;
}
h3, p { margin: 0; }
h3 { color: var(--text); font-size: 17px; }
small, .heading span, .hint { font-size: 13px; color: var(--quiet); }
.hint { line-height: 1.65; }
.heading, .summary, .rank, .line, .sources, .highlights p { display: flex; align-items: center; gap: 8px; }
.heading, .summary { justify-content: space-between; }
.heading { flex-wrap: wrap; }
header { margin-bottom: 14px; }
.overview { background: var(--overview-bg, #f5f0dc); }
.summary { margin-bottom: 20px; }
.summary img { width: min(37%, 150px); min-width: 0; height: 104px; object-fit: contain; }
.summary strong { font-size: 43px; line-height: 1; }
.summary h3 span { font-size: 14px; font-weight: 400; margin-left: 8px; }
.summary p { font-size: 13px; }
.sources { gap: 16px; margin: 12px 0 8px; }
.sources span::before { content: ''; display: inline-block; width: 9px; height: 9px; border-radius: 3px; margin-right: 6px; background: var(--accent); }
.sources span + span::before, .shop, .track .shop { background: var(--gold); }
.average b, .stars, .rank strong { color: var(--orange); }
.average small { margin-left: 5px; }
.overview .heading { font-size: 13px; }
.overview .heading span { font-size: 12px; }
.chart { position: relative; display: grid; grid-template-columns: repeat(var(--columns), minmax(0, 1fr)); margin: 12px 3px 0; }
.column { display: grid; justify-items: center; grid-template: 82px 16px / minmax(0, 1fr); gap: 5px; color: var(--quiet); font-size: 11px; }
.stack { width: min(65%, 25px); display: flex; flex-direction: column; justify-content: flex-end; border-radius: 4px; overflow: hidden; background: #203f360c; }
.home { background: var(--accent); }
.current { color: var(--text); font-weight: 700; }
.current .stack { outline: 1.5px solid var(--text); outline-offset: 1px; }
.chart input { position: absolute; inset: 0; width: 100%; height: 100%; padding: 0; border: 0; margin: 0; opacity: 0; cursor: pointer; appearance: none; }
.chart input::-webkit-slider-thumb { appearance: none; width: calc(100% / var(--columns)); }
.chart input::-moz-range-thumb { width: calc(100% / var(--columns)); }
.chart:focus-within { outline: 2px solid var(--accent); outline-offset: 4px; border-radius: 4px; }
.highlights { display: grid; gap: 8px; border-top: 1px solid var(--line); margin-top: 11px; padding-top: 14px; color: var(--quiet); font-size: 13px; }
.highlights b { color: var(--text); font-size: 15px; }
.segments button { min-width: 60px; }
ol { list-style: none; padding: 0; margin: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 15px; }
.rank b, .line b, .snippet, .highlights b, .tags span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rank small { margin-left: auto; flex-shrink: 0; }
.rank span, .rank strong { min-width: 45px; text-align: right; font-weight: 600; }
.track { height: 7px; background: var(--tint); border-radius: 5px; margin-top: 7px; }
.track div { height: 100%; background: var(--accent); border-radius: inherit; }
.more { display: block; min-height: 40px; margin: 5px auto -8px; background: transparent; border: 0; color: var(--accent); font-size: 13px; }
.tags { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
.tags button { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; margin: 0; min-height: 36px; border: none; padding: 6px 12px; border-radius: 20px; }
.tags button:not(.more) { color: var(--accent); background: var(--tint); }
.tags button[aria-pressed=true] { color: white; background: var(--accent); }
.tags small { color: inherit; }
.note { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; grid-template-rows: auto auto; align-items: center; gap: 5px 9px; width: 100%; padding: 12px 0; text-align: left; border: none; color: var(--text); background: none; }
.note + .note { border-top: 1px solid var(--line); }
.line b { font-size: 15px; }
.stars { font-size: 12px; flex-shrink: 0; }
.snippet { grid-row: 2; font-size: 13px; color: var(--quiet); }
.note small, .arrow { grid-row: 1 / 3; }
.note small { grid-column: 2; }
.arrow { grid-column: 3; font-size: 22px; color: var(--quiet); }
@media (max-width: 370px) {
  .summary img { width: 30%; }
  .summary strong { font-size: 36px; }
  .summary h3 span, .sources, .summary small { font-size: 12px; }
  .overview .heading span { font-size: 11px; }
  .segments button { min-width: 55px; }
}
</style>
