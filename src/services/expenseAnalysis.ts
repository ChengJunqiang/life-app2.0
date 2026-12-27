import type { ServerUser } from '../types';
import type { ExpenseRow } from '../utils/expenseReport';
import type { LifeApi } from './api';

type Range = readonly [string, string];
const PAGE_SIZE = 1000;
const INCOMPLETE = '支出明细不完整或已发生变化，请重新加载。';

export function canAnalyzeExpenses(user: ServerUser): boolean {
  return Number.isSafeInteger(user?.id) && user.id > 0 && user.isAdmin !== 0 &&
    Array.isArray(user.roles) && user.roles.includes('user') && !user.roles.includes('admin') &&
    Array.isArray(user.menuPermissions) && user.menuPermissions.includes('item');
}

function cents(value: number) {
  const raw = value * 100;
  const amount = Math.round(raw);
  // MySQL totals may contain floating point noise.
  if (!Number.isFinite(value) || value < 0 || !Number.isSafeInteger(amount) || Math.abs(raw - amount) > 0.0001) {
    throw new Error('支出金额格式异常。');
  }
  return amount;
}

function label(options: Map<string, string>, code: string, fallback: string) {
  return code ? options.get(code) || `${fallback}（${code}）` : fallback;
}

function validDay(date: string) {
  const time = Date.parse(date);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date;
}

export async function loadExpenses(
  api: LifeApi, userId: number, range: Range, previousRange: Range, isCurrent: () => boolean,
): Promise<{ rows: ExpenseRow[]; previousTotal: number }> {
  const user = await api.getCurrentUser();
  if (!isCurrent()) throw new Error('查询已取消。');
  if (!canAnalyzeExpenses(user) || user.id !== userId) throw new Error('当前账号无权查看个人支出报告。');

  async function query([start, end]: Range, limit: number, page = 1) {
    const { items, count, expense } = await api.listItems({
      createId: userId, type: 0, page, limit,
      itemDateStart: start + ' 00:00:00', itemDateEnd: end + ' 23:59:59',
    });
    const total = cents(expense);
    if (!Number.isSafeInteger(count) || items.length !== Math.min(count - (page - 1) * limit, limit) ||
        items.some(row => row.createId !== userId || row.type !== 0 || !validDay(row.itemDate) || row.itemDate < start || row.itemDate > end) ||
        (count === 0 && total !== 0) || (count === 1 && total !== cents(items[0].money))) {
      throw new Error(INCOMPLETE);
    }
    return { items, count, total };
  }

  const [first, previous, itemTypes, payTypes] = await Promise.all([
    query(range, PAGE_SIZE), query(previousRange, 1), api.getDictionary('item_type'), api.getDictionary('pay_type'),
  ]);
  const categories = new Map(itemTypes.map(entry => [entry.key, entry.value]));
  const payments = new Map(payTypes.map(entry => [entry.key, entry.value]));
  const rows: ExpenseRow[] = [];
  const seen = new Set<number>();
  let batch = first;
  let end = range[1];
  let page = 1;
  let expectedSum = first.total;
  let total = 0;
  while (isCurrent()) {
    const { items, count } = batch;
    const remaining = first.count - rows.length;
    if (count !== remaining + (page - 1) * PAGE_SIZE || batch.total !== expectedSum) throw new Error(INCOMPLETE);
    const more = items.length < remaining;
    // The API only orders by date. Re-read the entire boundary day to avoid unstable ties.
    const lastDay = items[items.length - 1]?.itemDate;
    const splitDay = more && lastDay !== items[0].itemDate;
    for (const row of items) {
      if (splitDay && row.itemDate === lastDay) continue;
      if (!Number.isSafeInteger(row.id) || row.id <= 0 || seen.has(row.id)) throw new Error(INCOMPLETE);
      seen.add(row.id);
      const amount = cents(row.money);
      total += amount;
      rows.push({
        id: row.id, date: row.itemDate, cents: amount, item: row.item.trim() || '未命名项目',
        category: label(categories, row.itemType, '未分类'), payment: label(payments, row.payType, '未注明'),
      });
    }
    if (!more) {
      if (total !== first.total) throw new Error(INCOMPLETE);
      return { rows, previousTotal: previous.total };
    }
    if (splitDay) {
      end = lastDay;
      expectedSum = first.total - total;
    }
    page = splitDay ? 1 : page + 1;
    batch = await query([range[0], end], PAGE_SIZE, page);
  }
  throw new Error('查询已取消。');
}
