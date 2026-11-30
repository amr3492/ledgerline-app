import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers.js';
import { postEntry, reverseEntry, trialBalance, profitAndLoss, getEntry } from '../src/ledger.js';
import { addBranch, addWarehouse, stockValuation } from '../src/org.js';

test('rejects unbalanced, one-sided, float and unknown-account entries', async () => {
  const db = await freshDb();
  await assert.rejects(postEntry(db, { date: '2026-11-01', lines: [{ account: '1000', debit: 100 }, { account: '4000', credit: 90 }] }), /not balanced/);
  await assert.rejects(postEntry(db, { date: '2026-11-01', lines: [{ account: '1000', debit: 100 }] }), /at least two/);
  await assert.rejects(postEntry(db, { date: '2026-11-01', lines: [{ account: '1000', debit: 10.5 }, { account: '4000', credit: 10.5 }] }), /integer/);
  await assert.rejects(postEntry(db, { date: '2026-11-01', lines: [{ account: '9999', debit: 5 }, { account: '4000', credit: 5 }] }), /unknown account/);
  assert.equal((await db.get('SELECT COUNT(*) n FROM journal_entries')).n, 0, 'failed posts leave nothing behind');
  assert.equal((await db.get('SELECT COUNT(*) n FROM journal_lines')).n, 0);
});

test('posted entries are immutable at the database level', async () => {
  const db = await freshDb();
  const { id } = await postEntry(db, { date: '2026-11-01', lines: [{ account: '1000', debit: 500 }, { account: '4000', credit: 500 }] });
  await assert.rejects(db.run('UPDATE journal_lines SET debit = 1 WHERE entry_id = ?', [id]), /immutable/);
  await assert.rejects(db.run('DELETE FROM journal_entries WHERE id = ?', [id]), /immutable/);
});

test('idempotent source key and reversal', async () => {
  const db = await freshDb();
  const l = [{ account: '1000', debit: 700 }, { account: '4000', credit: 700 }];
  const a = await postEntry(db, { date: '2026-11-02', source: 'x:1', lines: l });
  const b = await postEntry(db, { date: '2026-11-02', source: 'x:1', lines: l });
  assert.equal(b.duplicate, true); assert.equal(a.id, b.id);
  const r = await reverseEntry(db, a.id, '2026-11-03');
  assert.equal((await getEntry(db, r.id)).reverses, a.id);
  await assert.rejects(reverseEntry(db, a.id, '2026-11-03'), /already reversed/);
  assert.equal((await trialBalance(db)).rows.find((x) => x.code === '1000').balance, 0);
});

test('trial balance balances, filters by date and branch, P&L computes', async () => {
  const db = await freshDb();
  const b1 = await addBranch(db, { code: 'CAI', name: 'Cairo' }), b2 = await addBranch(db, { code: 'ASY', name: 'Assiut' });
  await postEntry(db, { date: '2026-11-01', branchId: b1, lines: [{ account: '1000', debit: 1000 }, { account: '4000', credit: 1000 }] });
  await postEntry(db, { date: '2026-11-05', branchId: b2, lines: [{ account: '1000', debit: 400 }, { account: '4000', credit: 400 }] });
  await postEntry(db, { date: '2026-11-06', branchId: b2, lines: [{ account: '5000', debit: 150 }, { account: '1200', credit: 150 }] });
  const all = await trialBalance(db);
  assert.equal(all.balanced, true); assert.equal(all.totalDebit, 1550);
  assert.equal((await trialBalance(db, { to: '2026-11-02' })).totalDebit, 1000);
  assert.equal((await trialBalance(db, { branchId: b2 })).totalDebit, 550);
  const pl = await profitAndLoss(db, { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual([pl.revenue, pl.expense, pl.netIncome], [1400, 150, 1250]);
  assert.equal((await profitAndLoss(db, { from: '2026-11-01', to: '2026-11-30', branchId: b2 })).netIncome, 250);
});

test('warehouses belong to branches and value stock', async () => {
  const db = await freshDb();
  const b = await addBranch(db, { code: 'CAI', name: 'Cairo' });
  const w = await addWarehouse(db, { code: 'W1', name: 'Main', branchId: b });
  await db.run('INSERT INTO stock_levels VALUES (?,?,?,?,?,?)', [w, 'A1', 'Item', 10, 250, 'now']);
  assert.equal((await stockValuation(db))[0].value, 2500);
  await assert.rejects(addWarehouse(db, { code: 'W1', name: 'dup' }));
});

test('nested transactions roll back to their savepoint only', async () => {
  const db = await freshDb();
  await db.tx(async (t) => {
    await t.run("INSERT INTO branches (code,name) VALUES ('A','a')");
    await assert.rejects(t.tx(async (t2) => { await t2.run("INSERT INTO branches (code,name) VALUES ('B','b')"); throw new Error('boom'); }), /boom/);
  });
  assert.deepEqual((await db.all('SELECT code FROM branches')).map((r) => r.code), ['A']);
});
