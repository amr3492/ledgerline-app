import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, mockSource } from './helpers.js';
import { syncAll, saleToEntry, Skip } from '../src/sync.js';
import { trialBalance } from '../src/ledger.js';
import { stockValuation } from '../src/org.js';

const live = (method, amount) => ({ method, amount, payment_mode: 'live' });
const data = () => ({
  customers: [{ id: 'c1', name: 'Mona', phone: '0100' }, { id: 'c2', name: 'Ali' }, { id: 'c2', deleted: true }],
  stock: [{ warehouse: 'W1', branch: 'cairo', sku: 'A1', name: 'Tea', qty: 20, unit_cost: 1000 }],
  purchases: [
    { id: 'order:1', kind: 'order', status: 'ordered', date: '2026-11-01', lines: [{ sku: 'A1', qty: 10, unit_cost: 1000 }] },
    { id: 'receipt:1', kind: 'receipt', status: 'partially_received', date: '2026-11-02', branch: 'cairo', supplier: 'Nile Co', number: 'PO-1',
      tax: null, paid: null, paid_method: null, not_recorded: true, lines: [{ sku: 'A1', qty: 10, received_qty: 4, unit_cost: 1000 }] },
    { id: 'draft:2', kind: 'receipt', status: 'draft', lines: [{ sku: 'A1', received_qty: 5, unit_cost: 1000 }] },
  ],
  sales: [
    { id: 'sale:1', number: 'S-1', created_at: '2026-11-02T10:00:00Z', branch: 'cairo', type: 'sale', status: 'completed', total: 11400, tax: 1400,
      payments: [live('cash', 10000), live('card', 1400)], lines: [{ sku: 'A1', qty: 2, unit_cost: 3000, cost_known: true }] },
    { id: 'return:1', original_sale_id: 'sale:1', number: 'R-1', created_at: '2026-11-03T10:00:00Z', branch: 'cairo', type: 'return', total: 5700, tax: 700,
      payments: [live('cash', 5700)], lines: [{ sku: 'A1', qty: 1, unit_cost: 3000, cost_known: true }] },
    { id: 'sale:3', created_at: '2026-11-03T11:00:00Z', total: 100, tax: 0, payments: [live('cash', 50)], lines: [] },
    { id: 'sale:4', created_at: '2026-11-04T11:00:00Z', total: 2000, tax: 0, payments: [live('cash', 2000)], lines: [{ sku: 'B', qty: 1, unit_cost: null, cost_known: false }] },
    { id: 'sale:5', created_at: '2026-11-04T12:00:00Z', total: 900, tax: 0, payments: [{ method: 'card', amount: 900, payment_mode: 'sandbox' }], lines: [] },
    { id: 'sale:6', created_at: '2026-11-05T12:00:00Z', total: 300, tax: 0, payments: [live('cash', 300)], lines: [] },
    { id: 'sale:6', updated_at: '2026-11-06T09:00:00Z', number: 'S-6', status: 'void', total: 300, tax: 0, payments: [live('cash', 300)], lines: [] },
    { id: 'sale:7', status: 'void', total: 10, tax: 0, payments: [live('cash', 10)], lines: [] },
  ],
});

test('sync applies amendments: receipts, sandbox, unknown cost, returns, voids, tombstones', async () => {
  const db = await freshDb();
  const rep = await syncAll(db, mockSource(data()), { now: '2026-11-30T00:00:00Z' });
  assert.equal(rep.customers.applied, 3);
  assert.equal((await db.get('SELECT COUNT(*) n FROM customers')).n, 1, 'tombstone removed c2');
  assert.deepEqual(rep.purchases.skipped, { not_a_receipt: 2 });
  assert.equal(rep.purchases.applied, 1);
  assert.deepEqual(rep.sales.skipped, { sandbox_payment: 1, void_not_posted: 1 });
  assert.equal(rep.sales.cost_unknown_lines, 1);
  assert.equal(rep.sales.errors.length, 1);
  assert.match(rep.sales.errors[0].error, /do not match total/);
  const tb = await trialBalance(db);
  assert.equal(tb.balanced, true);
  const bal = (c) => tb.rows.find((r) => r.code === c).balance;
  assert.equal(bal('2050'), -4000, 'received not invoiced: 4 x 10.00');
  assert.equal(bal('2000'), 0, 'no invented payable');
  assert.equal(bal('1300'), 0, 'no invented VAT input');
  assert.equal(bal('1000'), 10000 - 5700 + 2000 + 300 - 300, 'sale6 reversed by void');
  assert.equal(bal('1020'), 1400, 'sandbox card not posted');
  assert.equal(bal('4000'), -(10000 + 2000), 'sale 4 posts revenue even with unknown cost');
  assert.equal(bal('4100'), 5000);
  assert.equal(bal('5000'), 6000 - 3000, 'no COGS for unknown-cost line');
  assert.equal((await stockValuation(db)).find((x) => x.code === 'W1').value, 20000);
});

test('sandbox sales post only when explicitly included', async () => {
  const db = await freshDb();
  await syncAll(db, mockSource({ sales: [data().sales[4]] }), { includeSandbox: true });
  assert.equal((await trialBalance(db)).rows.find((r) => r.code === '1020').balance, 900);
});

test('sync is idempotent and a full re-read does not double-post', async () => {
  const db = await freshDb();
  await syncAll(db, mockSource(data()), { now: 'n1' });
  const n = (await db.get('SELECT COUNT(*) n FROM journal_entries')).n;
  await syncAll(db, mockSource(data()), { now: 'n2' });
  assert.equal((await db.get('SELECT COUNT(*) n FROM journal_entries')).n, n);
  await db.run('DELETE FROM sync_state');
  const full = await syncAll(db, mockSource(data()), { now: 'n3' });
  assert.equal((await db.get('SELECT COUNT(*) n FROM journal_entries')).n, n);
  assert.ok(full.sales.duplicates >= 4);
});

test('rejects float amounts, and sandbox raises Skip', () => {
  assert.throws(() => saleToEntry({ id: 'x', total: 10.5, payments: [live('cash', 10.5)], lines: [] }), /integer/);
  assert.throws(() => saleToEntry({ id: 'x', total: 5, payments: [{ method: 'card', amount: 5, payment_mode: 'sandbox' }] }), Skip);
});
