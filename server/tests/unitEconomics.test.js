import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildUnitEconomics, unitEconomicsWrites } from '../workbook/unitEconomics.js';

const serial = (y, m) => Date.UTC(y, m, 1) / 86400000 + 25569;
const dates = Array.from({ length: 120 }, (_, i) => serial(2016, 10 + i)); // Nov 2016 .. Oct 2026
const col = 'BCDEFGHIJKLMN';

function workbook({ entered = 12 } = {}) {
  const row = (v) => dates.map((_, i) => (i >= 120 - entered ? v : ''));
  const tracker = Array.from({ length: 13 }, () => Array(13).fill(0));
  const put = (a, v) => { tracker[Number(a.slice(1)) - 7][col.indexOf(a[0])] = v; };
  for (const c of col.slice(0, 12)) put(`${c}8`, 7000);
  Object.entries({ N8: 84000, N9: 900, N10: 240, N11: 864000, N12: 535680, N13: 212716, N18: 6.377 }).forEach(([a, v]) => put(a, v));
  const econ = Array.from({ length: 19 }, () => ['']);
  Object.entries({ 10: 3600, 11: 2232, 12: 886, 14: 5, 17: 350, 22: 446 }).forEach(([r, v]) => { econ[r - 5] = [v]; });
  return {
    labels: [['Leads'], ['New Customers'], ['Revenue']],
    dates: [dates],
    results: [row(75), row(20), row(72000)],
    tracker,
    econ,
    closed: [[serial(2026, 9)]],
  };
}

test('a full year gives cost per customer, return and payback', () => {
  const s = buildUnitEconomics(workbook());
  assert.equal(s.months.length, 12);
  assert.equal(s.asOf, '2026-10-01');
  assert.equal(s.months[0].marketing, 7000);
  assert.equal(s.complete, true);
  assert.equal(s.perCustomer.cost, 350);
  assert.equal(s.costLimit, 446);
  assert.equal(s.perDollar, 6.38);
  assert.equal(s.totals.afterMarketing, 128716);
  assert.equal(s.paybackMonths, 1.88);
});

test('a part year shows no cost per customer', () => {
  const s = buildUnitEconomics(workbook({ entered: 3 }));
  assert.equal(s.monthsEntered, 3);
  assert.equal(s.perCustomer, null);
  assert.equal(s.perDollar, null);
});

test('a workbook without the new rows is outdated and cannot be written', () => {
  const old = { ...workbook(), labels: [[''], [''], ['']] };
  assert.deepEqual(buildUnitEconomics(old), { outdated: true });
  assert.throws(() => unitEconomicsWrites(old, [{ month: '2026-10-01', leads: 1 }]), /needs an update/);
});

test('a save lands in that month\'s column; bad input is refused', () => {
  const [w] = unitEconomicsWrites(workbook(), [{ month: '2026-10-01', leads: '80', customers: 0, revenue: '' }]);
  assert.equal(w.address, 'DQ66:DQ68');
  assert.deepEqual(w.values, [[80], [0], ['']]);
  assert.throws(() => unitEconomicsWrites(workbook(), [{ month: '2020-01-01', leads: 1 }]), /last 12 months/);
  assert.throws(() => unitEconomicsWrites(workbook(), [{ month: '2026-10-01', leads: -1 }]), /zero or more/);
});
