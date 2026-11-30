import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, mockSource } from './helpers.js';
import { createApp } from '../src/server.js';

test('API: auth, journal post, trial balance, sync', async () => {
  const db = await freshDb();
  const source = mockSource({ customers: [{ id: 1, name: 'A' }] });
  const app = createApp(db, { apiKey: 'k', source });
  await new Promise((r) => app.listen(0, r));
  const base = `http://127.0.0.1:${app.address().port}`;
  const call = (path, opt = {}, key = 'k') => fetch(base + path, { ...opt, headers: { 'x-api-key': key, 'content-type': 'application/json' }, body: opt.body && JSON.stringify(opt.body) });
  assert.equal((await call('/api/accounts', {}, 'bad')).status, 401);
  assert.equal((await fetch(base + '/health')).status, 200);
  const bad = await call('/api/journal', { method: 'POST', body: { date: '2026-11-01', lines: [{ account: '1000', debit: 5 }, { account: '4000', credit: 4 }] } });
  assert.equal(bad.status, 400);
  const ok = await call('/api/journal', { method: 'POST', body: { date: '2026-11-01', lines: [{ account: '1000', debit: 5 }, { account: '4000', credit: 5 }] } });
  assert.equal(ok.status, 201);
  const tb = await (await call('/api/reports/trial-balance')).json();
  assert.equal(tb.totalDebit, 5);
  const sync = await (await call('/api/sync/tillpoint', { method: 'POST' })).json();
  assert.equal(sync.customers.applied, 1);
  app.close();
});

test('API: serves the Arabic RTL page without a key and lists journal entries', async () => {
  const db = await freshDb();
  const app = createApp(db, { apiKey: 'k' });
  await new Promise((r) => app.listen(0, r));
  const base = `http://127.0.0.1:${app.address().port}`;
  const html = await (await fetch(base + '/')).text();
  assert.match(html, /dir="rtl"/);
  const h = { 'x-api-key': 'k', 'content-type': 'application/json' };
  await fetch(base + '/api/journal', { method: 'POST', headers: h, body: JSON.stringify({ date: '2026-11-01', memo: 'm', lines: [{ account: '1000', debit: 5 }, { account: '4000', credit: 5 }] }) });
  const list = await (await fetch(base + '/api/journal', { headers: h })).json();
  assert.equal(list.length, 1); assert.equal(list[0].lines.length, 2); assert.equal(list[0].lines[0].account_name, 'Cash on hand');
  app.close();
});
