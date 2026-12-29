<template>
  <table class="calendar" :aria-label="start.slice(0, 4) + ' 年 ' + Number(start.slice(5, 7)) + ' 月咖啡打卡日历'">
    <thead>
      <tr><th v-for="weekday in '一二三四五六日'" :key="weekday" scope="col">周{{ weekday }}</th></tr>
    </thead>
    <tbody>
      <tr v-for="(week, row) in weeks" :key="row">
        <td v-for="(day, column) in week" :key="column">
          <time v-if="day" :datetime="day.date" :aria-current="day.date === currentDay ? 'date' : undefined"
            :class="{ checked: day.total > 0 }">
            {{ day.day }}<img v-if="day.total > 0" src="../../assets/coffee.svg" :alt="'喝了 ' + day.total + ' 杯咖啡'" />
          </time>
        </td>
      </tr>
    </tbody>
  </table>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { CoffeeReport } from '../../types';
import { coffeeCalendar } from '../../utils/coffeeCalendar';
import { today } from '../../utils/time';

const props = defineProps<Pick<CoffeeReport, 'start' | 'bars'>>();
const currentDay = today();
const weeks = computed(() => coffeeCalendar(props.start, props.bars));
</script>

<style scoped>
.calendar { width: 100%; table-layout: fixed; border-spacing: 0; text-align: center; color: var(--text); }
th { font-size: 13px; font-weight: 500; color: var(--quiet); padding-bottom: 8px; border-bottom: 1px solid var(--line); }
td { padding: 6px 3px 0; }
time { display: flex; justify-content: center; align-items: center; gap: 4px; height: 36px; border-radius: 9px; font-size: 14px; }
.checked { background: var(--panel, #fffefa); font-weight: 600; box-shadow: 0 1px 3px #14392916; }
.checked img { width: 28px; }
[aria-current="date"] { outline: 2px solid var(--accent); font-weight: 700; }
@media (max-width: 530px) {
  th { font-size: 12px; }
  time { flex-direction: column; gap: 0; height: 42px; line-height: 1.2; }
}
</style>
