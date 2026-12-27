export type Preset = '本月' | '上月' | '近30天' | '今年' | '';
export type TrendUnit = '日' | '周' | '月';
export type Dimension = 'category' | 'payment' | 'item';

export type ExpenseRow = {
  id: number;
  date: string;
  cents: number;
  item: string;
  category: string;
  payment: string;
};
export type ExpenseGroup = { name: string; rows: ExpenseRow[]; cents: number };
export type TrendBucket = { start: string; end: string; rows: ExpenseRow[]; cents: number };
export type ReportPeriod = {
  range: [string, string];
  previousRange: [string, string];
  days: number;
  comparison: string;
};

const dayMs = 86_400_000;
const amount = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function money(cents: number) {
  return '¥' + amount.format(Math.round(cents) / 100);
}

export function percent(part: number, total: number) {
  return total ? (part / total * 100).toFixed(1) + '%' : '—';
}

// Use the phone's local calendar for today, then UTC for whole days across DST.
function day(year: number, month: number, date: number) {
  return new Date(Date.UTC(year, month, date)).toISOString().slice(0, 10);
}

function offset(date: string, days: number) {
  return new Date(Date.parse(date) + days * dayMs).toISOString().slice(0, 10);
}

function lengthInDays([start, end]: ReportPeriod['range']) {
  return (Date.parse(end) - Date.parse(start)) / dayMs + 1;
}

function weekday(date: string) {
  return new Date(date).getUTCDay();
}

function isCalendarDay(value: string) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && offset(value, 0) === value;
}

export function periodFor(preset: Preset, custom?: readonly string[] | null, now = new Date()): ReportPeriod {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  const today = day(y, m, d);
  let range: ReportPeriod['range'];
  let previousRange: ReportPeriod['previousRange'];
  let comparison: string;
  if (preset === '本月') {
    range = [day(y, m, 1), today];
    previousRange = [day(y, m - 1, 1), day(y, m - 1, Math.min(d, new Date(y, m, 0).getDate()))];
    comparison = '上月同期';
  } else if (preset === '上月') {
    range = [day(y, m - 1, 1), day(y, m, 0)];
    previousRange = [day(y, m - 2, 1), day(y, m - 1, 0)];
    comparison = '前一个月';
  } else if (preset === '今年') {
    range = [day(y, 0, 1), today];
    previousRange = [day(y - 1, 0, 1), day(y - 1, m, Math.min(d, new Date(y - 1, m + 1, 0).getDate()))];
    comparison = '去年同期';
  } else {
    if (preset === '近30天') {
      range = [offset(today, -29), today];
    } else {
      if (!custom || custom.length !== 2 || !isCalendarDay(custom[0]) || !isCalendarDay(custom[1])) {
        throw new Error('请选择有效的开始日期和结束日期。');
      }
      if (custom[0] > custom[1]) throw new Error('开始日期不能晚于结束日期。');
      range = [custom[0], custom[1]];
    }
    const days = lengthInDays(range);
    previousRange = [offset(range[0], -days), offset(range[0], -1)];
    comparison = '前' + days + '天';
  }
  return { range, previousRange, comparison, days: lengthInDays(range) };
}

export function sum(rows: readonly { cents: number }[]) {
  return rows.reduce((total, row) => total + row.cents, 0);
}

export function groupExpenses(rows: readonly ExpenseRow[], field: Dimension) {
  const groups = new Map<string, ExpenseGroup>();
  for (const row of rows) {
    const name = row[field];
    let group = groups.get(name);
    if (!group) {
      group = { name, rows: [], cents: 0 };
      groups.set(name, group);
    }
    group.cents += row.cents;
    group.rows.push(row);
  }
  return Array.from(groups.values()).sort((a, b) => b.cents - a.cents);
}

export function summarize(rows: readonly ExpenseRow[], period: ReportPeriod) {
  const { days, range } = period;
  const total = sum(rows);
  const weekend = (date: string) => [0, 6].includes(weekday(date));
  let weekendDays = Math.floor(days / 7) * 2;
  for (let i = 0; i < days % 7; i++) {
    if (weekend(offset(range[0], i))) weekendDays++;
  }
  const weekendTotal = sum(rows.filter(row => weekend(row.date)));
  return {
    total,
    daily: total / days,
    average: rows.length ? total / rows.length : 0,
    activeDays: new Set(rows.map(row => row.date)).size,
    weekendDaily: weekendDays ? weekendTotal / weekendDays : 0,
    weekdayDaily: days > weekendDays ? (total - weekendTotal) / (days - weekendDays) : 0,
    largest: rows.reduce<ExpenseRow | null>((best, row) => !best || row.cents > best.cents ? row : best, null),
  };
}

// Keep empty intervals and clip the first and last weeks or months to the selected dates.
export function trend(rows: readonly ExpenseRow[], [start, end]: ReportPeriod['range'], unit: TrendUnit) {
  const buckets: TrendBucket[] = [];
  const byDay = new Map<string, TrendBucket>();
  for (let date = start; date <= end; date = offset(date, 1)) {
    if (date === start || unit === '日' || (unit === '周' ? weekday(date) === 1 : date.endsWith('-01'))) {
      buckets.push({ start: date, end: date, cents: 0, rows: [] });
    }
    const bucket = buckets[buckets.length - 1];
    bucket.end = date;
    byDay.set(date, bucket);
    if (date === end) break;
  }
  for (const row of rows) {
    const bucket = byDay.get(row.date);
    if (!bucket) throw new Error('支出日期超出所选范围。');
    bucket.cents += row.cents;
    bucket.rows.push(row);
  }
  return buckets;
}
