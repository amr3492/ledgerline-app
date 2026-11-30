import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { freshDb } from './helpers.js';

async function boot() {
  const db = await freshDb();
  const server = createApp(db, { apiKey: 'machine-key', authSecret: 'test-secret', setupToken: 'setup-token' }).listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, method = 'GET', body, headers = {}) => {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  return { db, call, close: async () => { await new Promise((r) => server.close(r)); } };
}

test('setup runs once, login issues a session token, and anonymous API calls are rejected', async () => {
  const x = await boot();
  try {
    assert.equal((await x.call('/api/accounts')).status, 401);
    assert.equal((await x.call('/api/setup')).body.required, true);
    assert.equal((await x.call('/api/setup', 'POST', { setup_token: 'wrong', email: 'amrelsen26@gmail.com', name: 'Amr', password: 'a-long-password' })).status, 403);
    assert.equal((await x.call('/api/setup', 'POST', { setup_token: 'setup-token', email: 'amrelsen26@gmail.com', name: 'Amr', password: 'short' })).status, 400);
    assert.equal((await x.call('/api/setup', 'POST', { setup_token: 'setup-token', email: 'amrelsen26@gmail.com', name: 'Amr', password: 'a-long-password' })).status, 201);
    assert.equal((await x.call('/api/setup')).body.required, false);
    assert.equal((await x.call('/api/setup', 'POST', { setup_token: 'setup-token', email: 'other@example.com', name: 'Other', password: 'a-long-password' })).status, 409);
    assert.equal((await x.call('/api/auth/login', 'POST', { email: 'amrelsen26@gmail.com', password: 'wrong-password' })).status, 401);
    const login = await x.call('/api/auth/login', 'POST', { email: 'amrelsen26@gmail.com', password: 'a-long-password' });
    assert.equal(login.status, 200);
    const token = login.body.token;
    assert.ok(token, 'a token comes back');
    const accounts = await x.call('/api/accounts', 'GET', undefined, { authorization: 'Bearer ' + token });
    assert.equal(accounts.status, 200);
    assert.ok(accounts.body.length >= 15, 'chart of accounts is readable after login');
    assert.equal((await x.call('/api/auth/me', 'GET', undefined, { authorization: 'Bearer ' + token })).body.user.email, 'amrelsen26@gmail.com');
    assert.equal((await x.call('/api/accounts', 'GET', undefined, { authorization: 'Bearer nope' })).status, 401);
    assert.equal((await x.call('/api/accounts', 'GET', undefined, { 'x-api-key': 'machine-key' })).status, 200);
  } finally { await x.close(); }
});
