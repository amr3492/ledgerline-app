import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { hashPassword, verifyPassword, signToken, verifyToken, validEmail } from './auth.js';
import { openDb } from './db.js';
import { seedCoa } from './coa.js';
import { postEntry, reverseEntry, getEntry, listEntries, trialBalance, profitAndLoss, addAccount } from './ledger.js';
import { addBranch, addWarehouse, listBranches, listWarehouses, stockValuation } from './org.js';
import { syncAll, httpSource } from './sync.js';

const PAGE = () => readFileSync(fileURLToPath(new URL('../public/index.html', import.meta.url)));
const STATIC = {
  '/style.css': 'text/css; charset=utf-8',
  '/app.js': 'text/javascript; charset=utf-8',
  '/ui.js': 'text/javascript; charset=utf-8',
};
const sameKey = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && timingSafeEqual(x, y); };

export function createApp(db, { apiKey, tillpointUrl, tillpointKey, source, authSecret, setupToken } = {}) {
  const src = source || (tillpointUrl ? httpSource(tillpointUrl, tillpointKey) : null);
  const send = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const readBody = (req) => new Promise((ok, no) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch { no(new Error('invalid JSON')); } }); });
  const num = (v) => (v ? +v : null);
  const secret = authSecret || apiKey || 'ledgerline-dev-secret';
  const bearer = (r) => { const h = String(r.headers.authorization || ''); return h.startsWith('Bearer ') ? h.slice(7).trim() : ''; };

  return http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    try {
      const q = u.searchParams, m = req.method, p = u.pathname;
      if (m === 'GET' && (p === '/' || p === '/index.html')) { const page = PAGE(); res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(page); }
      if (m === 'GET' && STATIC[p]) { const body = readFileSync(fileURLToPath(new URL(`../public${p}`, import.meta.url))); res.writeHead(200, { 'content-type': STATIC[p], 'cache-control': 'public, max-age=300' }); return res.end(body); }
      if (p === '/health') return send(res, 200, { ok: true });
      if (m === 'GET' && p === '/api/setup') return send(res, 200, { required: !(await db.get('SELECT id FROM users LIMIT 1')) });
      if (m === 'POST' && p === '/api/setup') {
        const b = await readBody(req);
        if (await db.get('SELECT id FROM users LIMIT 1')) return send(res, 409, { error: 'already configured' });
        if (!setupToken || !sameKey(b.setup_token, setupToken)) return send(res, 403, { error: 'valid setup token required' });
        const email = String(b.email || '').trim().toLowerCase();
        const name = String(b.name || '').trim();
        if (!validEmail(email) || !name || String(b.password || '').length < 10) return send(res, 400, { error: 'name, a valid email and a password of at least 10 characters required' });
        // Installations created before the email-only schema still carry a required username
        // column, so add it only where the column actually exists. New databases have none.
        const userColumns = await db.all('PRAGMA table_info(users)');
        const hasUsername = userColumns.some((column) => column.name === 'username');
        if (hasUsername) await db.run('INSERT INTO users (username,email,name,password_hash) VALUES (?,?,?,?)', [email.split('@')[0].slice(0, 40), email, name, await hashPassword(b.password)]);
        else await db.run('INSERT INTO users (email,name,password_hash) VALUES (?,?,?)', [email, name, await hashPassword(b.password)]);
        return send(res, 201, { ok: true });
      }
      if (m === 'POST' && p === '/api/auth/login') {
        const b = await readBody(req);
        const email = String(b.email || b.username || '').trim().toLowerCase();
        const user = await db.get('SELECT * FROM users WHERE email = ?', [email]);
        if (!user || !(await verifyPassword(b.password, user.password_hash))) return send(res, 401, { error: 'wrong email or password' });
        return send(res, 200, { token: signToken({ sub: user.id, e: user.email }, secret), user: { id: user.id, email: user.email, name: user.name } });
      }
      if (m === 'GET' && p === '/api/auth/me') {
        const t = verifyToken(bearer(req), secret);
        const user = t ? await db.get('SELECT id,email,name FROM users WHERE id = ?', [t.sub]) : null;
        if (!user) return send(res, 401, { error: 'sign in required' });
        return send(res, 200, { user });
      }
      const machine = apiKey ? sameKey(req.headers['x-api-key'], apiKey) : false;
      if (!machine && !verifyToken(bearer(req), secret)) return send(res, 401, { error: 'sign in required' });
      if (m === 'GET' && p === '/api/accounts') return send(res, 200, await db.all('SELECT * FROM accounts ORDER BY code'));
      if (m === 'POST' && p === '/api/accounts') { await addAccount(db, await readBody(req)); return send(res, 201, { ok: true }); }
      if (m === 'GET' && p === '/api/branches') return send(res, 200, await listBranches(db));
      if (m === 'POST' && p === '/api/branches') return send(res, 201, { id: await addBranch(db, await readBody(req)) });
      if (m === 'GET' && p === '/api/warehouses') return send(res, 200, await listWarehouses(db));
      if (m === 'POST' && p === '/api/warehouses') return send(res, 201, { id: await addWarehouse(db, await readBody(req)) });
      if (m === 'GET' && p === '/api/stock-valuation') return send(res, 200, await stockValuation(db));
      if (m === 'GET' && p === '/api/journal') return send(res, 200, await listEntries(db, { limit: +q.get('limit') || 50, before: +q.get('before') || undefined }));
      if (m === 'POST' && p === '/api/journal') return send(res, 201, await postEntry(db, await readBody(req)));
      const je = p.match(/^\/api\/journal\/(\d+)(\/reverse)?$/);
      if (je && m === 'GET') { const e = await getEntry(db, +je[1]); return e ? send(res, 200, e) : send(res, 404, { error: 'not found' }); }
      if (je && je[2] && m === 'POST') { const b = await readBody(req); return send(res, 201, await reverseEntry(db, +je[1], b.date, b.memo)); }
      if (m === 'GET' && p === '/api/reports/trial-balance') return send(res, 200, await trialBalance(db, { to: q.get('to'), branchId: num(q.get('branch')) }));
      if (m === 'GET' && p === '/api/reports/pnl') return send(res, 200, await profitAndLoss(db, { from: q.get('from'), to: q.get('to'), branchId: num(q.get('branch')) }));
      if (m === 'GET' && p === '/api/sync/state') return send(res, 200, { configured: !!src, state: await db.all('SELECT * FROM sync_state'), customers: (await db.get('SELECT COUNT(*) n FROM customers')).n });
      if (m === 'POST' && p === '/api/sync/tillpoint') {
        if (!src) return send(res, 400, { error: 'Tillpoint source not configured (TILLPOINT_URL, TILLPOINT_API_KEY)' });
        return send(res, 200, await syncAll(db, src));
      }
      send(res, 404, { error: 'not found' });
    } catch (e) { send(res, 400, { error: e.message }); }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const db = await openDb(process.env.DATABASE_URL || 'file:ledgerline.db', process.env.DATABASE_AUTH_TOKEN);
  await seedCoa(db);
  if (!process.env.API_KEY) console.warn('API_KEY is not set: machine access to the API is disabled.');
  if (!process.env.AUTH_SECRET) console.warn('AUTH_SECRET is not set: session tokens fall back to API_KEY.');
  const app = createApp(db, { apiKey: process.env.API_KEY, tillpointUrl: process.env.TILLPOINT_URL, tillpointKey: process.env.TILLPOINT_API_KEY, authSecret: process.env.AUTH_SECRET, setupToken: process.env.SETUP_TOKEN });
  app.listen(process.env.PORT || 3100, () => console.log('ledgerline listening on', process.env.PORT || 3100));
}
