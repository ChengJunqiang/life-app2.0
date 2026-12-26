import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadTs } from './load-ts.mjs';

const { periodFor, money, percent, sum, groupExpenses, summarize, trend } =
  await loadTs('../src/utils/expenseReport.ts');

test('calendar presets use the local day and clamp comparison dates to shorter months', () => {
  const january = new Date(2026, 0, 1, 0, 5);
  assert.deepEqual(periodFor('本月', null, january), {
    range: ['2026-01-01', '2026-01-01'], previousRange: ['2025-12-01', '2025-12-01'],
    days: 1, comparison: '上月同期',
  });
  assert.deepEqual(periodFor('上月', null, january), {
    range: ['2025-12-01', '2025-12-31'], previousRange: ['2025-11-01', '2025-11-30'],
    days: 31, comparison: '前一个月',
  });
  const march = periodFor('本月', null, new Date(2024, 2, 31, 23, 59));
  assert.deepEqual(march.previousRange, ['2024-02-01', '2024-02-29']);
  assert.deepEqual(periodFor('今年', null, new Date(2024, 1, 29)), {
    range: ['2024-01-01', '2024-02-29'], previousRange: ['2023-01-01', '2023-02-28'],
    days: 60, comparison: '去年同期',
  });
});

test('rolling and custom periods compare adjacent, equally long, inclusive ranges', () => {
  assert.deepEqual(periodFor('近30天', null, new Date(2026, 2, 16)), {
    range: ['2026-02-15', '2026-03-16'], previousRange: ['2026-01-16', '2026-02-14'],
    comparison: '前30天', days: 30,
  });
  assert.deepEqual(periodFor('', ['2025-12-31', '2026-01-02']), {
    range: ['2025-12-31', '2026-01-02'], previousRange: ['2025-12-28', '2025-12-30'],
    comparison: '前3天', days: 3,
  });
  const oneDay = periodFor('', ['2024-03-01', '2024-03-01']);
  assert.equal(oneDay.days, 1);
  assert.deepEqual(oneDay.previousRange, ['2024-02-29', '2024-02-29']);
});

test('custom ranges reject missing, impossible or reversed dates before computing totals', () => {
  for (const range of [undefined, null, [], ['2026-01-01'], ['', '2026-01-01'], ['2026-01-01', ''],
    ['2026-02-29', '2026-03-01'], ['2026-13-01', '2026-12-31'], ['2026-3-1', '2026-03-31']]) {
    assert.throws(() => periodFor('', range), /请选择有效的开始日期和结束日期/);
  }
  assert.throws(() => periodFor('', ['2026-02-01', '2026-01-31']), /开始日期不能晚于结束日期/);
});

const period = periodFor('', ['2026-01-30', '2026-02-07']);
const rows = [
  { id: 1, date: '2026-02-07', cents: 501, category: '餐饮', payment: '微信', item: '早餐' },
  { id: 2, date: '2026-02-07', cents: 100, category: '交通', payment: '微信', item: '地铁' },
  { id: 3, date: '2026-02-02', cents: 500, category: '餐饮', payment: '现金', item: '早餐' },
  { id: 4, date: '2026-01-30', cents: 10, category: '交通', payment: '现金', item: '地铁' },
];

test('averages include days without spending and use separate weekday and weekend denominators', () => {
  const summary = summarize(rows, period);
  assert.deepEqual(summary, {
    total: 1111, daily: 1111 / 9, average: 1111 / 4, activeDays: 3,
    weekendDaily: 601 / 3, weekdayDaily: 510 / 6, largest: rows[0],
  });
  assert.equal(money(summary.average), '¥2.78');
  assert.equal(money(123456.5), '¥1,234.57');
  assert.equal(percent(601, 1111), '54.1%');
  assert.equal(percent(0, 0), '—');
});

test('an empty period and an all-weekend period have no missing or infinite averages', () => {
  const saturday = periodFor('', ['2026-02-07', '2026-02-07']);
  assert.deepEqual(summarize([], saturday), {
    total: 0, daily: 0, average: 0, activeDays: 0, weekendDaily: 0, weekdayDaily: 0, largest: null,
  });
  const weekend = summarize(rows.slice(0, 2), saturday);
  assert.equal(weekend.weekendDaily, 601);
  assert.equal(weekend.weekdayDaily, 0);
  assert.equal(groupExpenses([], 'item').length, 0);
});

test('rankings reconcile across all dimensions and retain the original detail rows', () => {
  for (const field of ['category', 'payment', 'item']) {
    const groups = groupExpenses(rows, field);
    assert.equal(sum(groups), sum(rows));
    assert.ok(groups[0].cents > groups[1].cents);
    for (const group of groups) {
      assert.deepEqual(group.rows, rows.filter(row => row[field] === group.name));
      assert.equal(group.cents, sum(group.rows));
    }
  }
  assert.equal(groupExpenses(rows, 'category')[0].cents, 1001);
  assert.equal(groupExpenses(rows, 'payment')[0].cents, 601);
});

test('trends fill empty days and clip Monday weeks and months to the selected dates', () => {
  const daily = trend(rows, period.range, '日');
  assert.equal(daily.length, 9);
  assert.deepEqual(daily[1], { start: '2026-01-31', end: '2026-01-31', cents: 0, rows: [] });
  assert.deepEqual(daily[8].rows, rows.slice(0, 2));
  const weekly = trend(rows, period.range, '周');
  const monthly = trend(rows, period.range, '月');
  const bounds = bucket => [bucket.start, bucket.end, bucket.cents];
  assert.deepEqual(weekly.map(bounds), [
    ['2026-01-30', '2026-02-01', 10], ['2026-02-02', '2026-02-07', 1101],
  ]);
  assert.deepEqual(monthly.map(bounds), [
    ['2026-01-30', '2026-01-31', 10], ['2026-02-01', '2026-02-07', 1101],
  ]);
  for (const series of [daily, weekly, monthly]) assert.equal(sum(series), sum(rows));
});
