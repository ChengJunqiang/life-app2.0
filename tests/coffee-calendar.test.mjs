import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { compile, createSSRApp } from 'vue';
import { parse } from 'vue/compiler-sfc';
import { renderToString } from 'vue/server-renderer';
import { loadTs } from './load-ts.mjs';

const { coffeeCalendar } = await loadTs('../src/utils/coffeeCalendar.ts');
const calendar = await readFile(new URL('../src/components/coffee/CoffeeCalendar.vue', import.meta.url), 'utf8');
const render = compile(parse(calendar).descriptor.template.content);

test('monthly check-ins use one icon per drinking day including leap day, not one per cup', async () => {
  const start = '2024-02-01';
  const bars = Array.from({ length: 29 }, () => ({ total: 0 }));
  bars[0] = { total: 1 };
  bars[28] = { total: 3 };
  const weeks = coffeeCalendar(start, bars);
  assert.deepEqual(weeks[0].slice(0, 3), [null, null, null]);
  assert.deepEqual(weeks[4][3], { day: 29, date: '2024-02-29', total: 3 });
  assert.deepEqual(weeks[4].slice(4), [null, null, null]);
  const html = await renderToString(createSSRApp({ render, data: () => ({ weeks, start, currentDay: '2024-02-29' }) }));
  assert.equal(html.match(/<img /g).length, 2);
  assert.match(html, /datetime="2024-02-29"[^>]*aria-current="date"[^>]*>29<img [^>]*alt="喝了 3 杯咖啡"/);
  assert.equal(html.match(/aria-current="date"/g).length, 1);
});

test('empty months are Monday-first, with four to six rows and no adjacent month dates', async () => {
  for (const [start, length, rows, first] of [
    ['2027-02-01', 28, 4, 0], ['2026-12-01', 31, 5, 1], ['2026-11-01', 30, 6, 6],
  ]) {
    const weeks = coffeeCalendar(start, Array.from({ length }, () => ({ total: 0 })));
    assert.equal(weeks.length, rows);
    assert.ok(weeks.every(week => week.length === 7));
    assert.equal(weeks[0][first].date, start);
    const days = weeks.flat().filter(Boolean);
    assert.equal(days.length, length);
    assert.equal(days.at(-1).day, length);
    const html = await renderToString(createSSRApp({ render, data: () => ({ weeks, start, currentDay: '2026-12-29' }) }));
    assert.doesNotMatch(html, /<img /);
    assert.equal(html.includes('aria-current="date"'), start === '2026-12-01');
  }
});
