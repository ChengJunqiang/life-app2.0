import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadTs } from './load-ts.mjs';

const { createLifeApi } = await loadTs('../src/services/api.ts');
const { canAnalyzeExpenses, loadExpenses } = await loadTs('../src/services/expenseAnalysis.ts');
const range = ['2026-03-01', '2026-03-31'];
const previous = ['2026-02-01', '2026-02-28'];
const user = { id: 7, account: 'example', roles: ['user'], menuPermissions: ['item'], isAdmin: 1 };
const current = () => true;
const api = createLifeApi({ serverUrl: 'https://life.example.test', token: 'test-session' });

function expense(id, itemDate = range[1]) {
  return { id, createId: '7', itemDate, item: ' 午饭 ', type: '0', money: '0.10', itemType: 0, payType: '1', remark: '私人备注' };
}

function page(data) {
  return { status: 200, count: data.length, sum: (data.length / 10).toFixed(2), data };
}

async function run(query, { previousPage = page([]), isCurrent = current } = {}) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const { pathname, searchParams } = new URL(url);
    const params = Object.fromEntries(searchParams);
    calls.push({ pathname, params, init });
    if (pathname === '/life/auth/info') return Response.json({ status: 200, data: user });
    if (pathname === '/life/dictionaries/options/query') {
      return Response.json({ data: params.type === 'item_type' ? [{ key: '0', value: '餐饮' }] : [{ key: 1, value: '现金' }] });
    }
    if (pathname !== '/life/items/query') throw new Error('unexpected request');
    return Response.json(params.limit === '1' ? previousPage : query(params));
  };
  try {
    const result = await loadExpenses(api, user.id, range, previous, isCurrent);
    return { ...result, calls };
  } finally {
    globalThis.fetch = original;
  }
}

test('entry and loader require the current ordinary account with personal ledger permission', async () => {
  assert.equal(canAnalyzeExpenses(user), true);
  const denied = [
    null, { ...user, id: 0 }, { ...user, isAdmin: 0 }, { ...user, roles: ['admin', 'user'] },
    { ...user, roles: undefined }, { ...user, menuPermissions: ['itemTemplate'] },
  ];
  for (const account of denied) assert.equal(canAnalyzeExpenses(account), false);
  for (const account of [...denied, { ...user, id: 8 }]) {
    const stale = { getCurrentUser: async () => account, listItems: () => assert.fail('unexpected ledger request') };
    await assert.rejects(loadExpenses(stale, user.id, range, previous, current), /无权/);
  }
  await assert.rejects(loadExpenses({ getCurrentUser: async () => user }, user.id, range, previous, () => false), /已取消/);
});

test('uses fresh authentication, complete days, explicit owner and the previous period aggregate', async () => {
  const data = [expense(1), { ...expense(2), money: '0.2000', itemType: 18, payType: null }, { ...expense(3), money: 0 }];
  const { rows, previousTotal, calls } = await run(() => ({ ...page(data), sum: 0.1 + 0.2 }), {
    previousPage: { status: 200, count: '26', sum: '930.07', data: [expense(4, previous[1])] },
  });
  assert.equal(calls[0].pathname, '/life/auth/info');
  assert.equal(calls[0].init.cache, 'no-store');
  assert.equal(calls.every(call => call.init.headers.get('Authorization') === 'Bearer test-session'), true);
  assert.deepEqual(calls.filter(call => call.pathname === '/life/items/query').map(call => call.params), [
    { type: '0', createId: '7', page: '1', limit: '1000', itemDateStart: '2026-03-01 00:00:00', itemDateEnd: '2026-03-31 23:59:59' },
    { type: '0', createId: '7', page: '1', limit: '1', itemDateStart: '2026-02-01 00:00:00', itemDateEnd: '2026-02-28 23:59:59' },
  ]);
  assert.equal(previousTotal, 93007);
  assert.deepEqual(rows[0], { id: 1, date: range[1], item: '午饭', category: '餐饮', payment: '现金', cents: 10 });
  assert.equal(rows[1].cents, 20);
  assert.match(rows[1].category, /18/);
  assert.equal(rows[1].payment, '未注明');
  assert.equal(rows[2].cents, 0);
  assert.deepEqual((await run(() => page([]))).rows, []);
});

test('rejects missing report fields, invalid amounts, out-of-scope rows and another owner in either period', async () => {
  for (const change of [
    { type: 1 }, { type: 99 }, { type: 100 }, { type: 101 }, { type: null }, { createId: 8 },
    { createId: undefined }, { itemDate: previous[1] }, { itemDate: '2026-03-2' }, { money: null }, { money: '0.101' }, { money: '-1' },
  ]) {
    await assert.rejects(run(() => page([{ ...expense(1), ...change }])), /不完整|金额/);
  }
  for (const change of [{ status: undefined }, { sum: null }, { count: undefined }, { sum: 1 }]) {
    await assert.rejects(run(() => ({ ...page([]), ...change })), /不完整/);
  }
  const wrongOwner = { ...expense(4, previous[1]), createId: 8 };
  await assert.rejects(run(() => page([]), { previousPage: page([wrongOwner]) }), /不完整/);
  await assert.rejects(run(() => page([]), { previousPage: { ...page([]), sum: undefined } }), /不完整/);
});

test('re-reads a complete boundary day when equal dates change order across pages', async () => {
  const data = Array.from({ length: 1005 }, (_, index) => expense(index + 1, index < 991 ? range[1] : range[0]));
  const { rows, calls } = await run(params => params.itemDateEnd.startsWith(range[1])
    ? { ...page(data), data: data.slice(0, 1000) } : page(data.slice(991).reverse()));
  assert.equal(calls.at(-1).params.itemDateEnd, range[0] + ' 23:59:59');
  assert.equal(calls.at(-1).params.page, '1');
  assert.equal(calls.at(-1).params.createId, '7');
  assert.equal(new Set(rows.map(row => row.id)).size, data.length);
  assert.equal(rows.reduce((sum, row) => sum + row.cents, 0), 10050);
});

test('single-day pagination rejects duplicates, missing pages, changing totals and obsolete requests', async () => {
  const data = Array.from({ length: 1001 }, (_, index) => expense(index + 1));
  const batch = page(data);
  const query = second => params => params.page === '1'
    ? { ...batch, data: data.slice(0, 1000) }
    : { ...batch, data: data.slice(1000), ...second };
  assert.equal((await run(query())).rows.length, 1001);
  for (const change of [{ data: [expense('1')] }, { data: [] }, { count: 1002 }, { sum: 55 }, { data: [{ ...expense(1001), money: 1 }] }]) {
    await assert.rejects(run(query(change)), /不完整/);
  }
  let checks = 0;
  await assert.rejects(run(query(), { isCurrent: () => ++checks === 1 }), /已取消/);
});
