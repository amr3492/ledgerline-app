import { postEntry, reverseEntry } from './ledger.js';

const METHOD_ACCOUNT = { cash: '1000', bank: '1010', card: '1020', wallet: '1020', credit: '1100', account: '1100' };
const RESOURCES = ['customers', 'stock', 'purchases', 'sales'];

/** HTTP client for the Tillpoint export contract (docs/TILLPOINT_EXPORT_CONTRACT.md). */
export function httpSource(baseUrl, apiKey, fetchImpl = fetch, prefix = '/api/export/v1/') {
  return async (resource, cursor, limit = 200) => {
    const u = new URL(`${prefix}${resource}`, baseUrl);
    if (cursor) u.searchParams.set('cursor', cursor);
    u.searchParams.set('limit', String(limit));
    const r = await fetchImpl(u, { headers: { 'x-api-key': apiKey } });
    if (!r.ok) throw new Error(`Tillpoint ${resource} export failed: HTTP ${r.status}`);
    return r.json();
  };
}

async function branchFor(db, ref) {
  if (!ref) return null;
  const b = await db.get('SELECT id FROM branches WHERE tillpoint_ref = ?', [String(ref)]);
  if (b) return b.id;
  return (await db.run('INSERT INTO branches (code,name,tillpoint_ref) VALUES (?,?,?)', [`TP-${ref}`, `Tillpoint ${ref}`, String(ref)])).lastId;
}
async function warehouseFor(db, code, branchId) {
  const w = await db.get('SELECT id FROM warehouses WHERE code = ?', [String(code)]);
  if (w) return w.id;
  return (await db.run('INSERT INTO warehouses (code,name,branch_id) VALUES (?,?,?)', [String(code), `Warehouse ${code}`, branchId])).lastId;
}
const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
const int = (n, what) => { if (!Number.isInteger(n)) throw new Error(`${what} must be integer piastres`); return n; };

export class Skip extends Error { constructor(reason) { super(reason); this.reason = reason; } }

/**
 * Sale or return -> journal entry. Amounts are positive; type=return flips the sides.
 * - status void: not posted here (see applySale, which reverses an already posted entry).
 * - sandbox payments (payment_mode "sandbox") are not real money: the whole sale is skipped unless includeSandbox.
 * - lines with cost_known false (or null unit_cost) get no COGS; they are counted as cost_unknown, never costed at today's price.
 */
export function saleToEntry(s, { includeSandbox = false } = {}) {
  const total = int(s.total, 'total'), tax = int(s.tax ?? 0, 'tax');
  if (!includeSandbox && (s.payments || []).some((p) => p.payment_mode === 'sandbox')) throw new Skip('sandbox_payment');
  const pay = sum(s.payments || [], (p) => int(p.amount, 'payment'));
  if (pay !== total) throw new Error(`payments ${pay} do not match total ${total}`);
  const net = total - tax;
  let costUnknown = 0;
  const cogs = sum(s.lines || [], (l) => {
    if (l.cost_known === false || l.unit_cost == null) { costUnknown++; return 0; }
    return int(l.qty, 'qty') * int(l.unit_cost, 'unit_cost');
  });
  const isReturn = s.type === 'return';
  const lines = [];
  const cash = (p) => ({ account: METHOD_ACCOUNT[p.method] ?? (() => { throw new Error(`unknown payment method ${p.method}`); })() });
  for (const p of s.payments) lines.push(isReturn ? { ...cash(p), credit: p.amount } : { ...cash(p), debit: p.amount });
  if (net) lines.push(isReturn ? { account: '4100', debit: net } : { account: '4000', credit: net });
  if (tax) lines.push(isReturn ? { account: '2100', debit: tax } : { account: '2100', credit: tax });
  if (cogs) {
    lines.push(isReturn ? { account: '1200', debit: cogs } : { account: '5000', debit: cogs });
    lines.push(isReturn ? { account: '5000', credit: cogs } : { account: '1200', credit: cogs });
  }
  return { date: s.created_at, memo: `Tillpoint ${isReturn ? 'return' : 'sale'} ${s.number ?? s.id}${s.original_sale_id ? ` (of ${s.original_sale_id})` : ''}`, source: `tillpoint:sale:${s.id}`, lines, costUnknown };
}

/**
 * Tillpoint purchases are orders plus goods receipts, not supplier bills.
 * Only a goods receipt posts: Dr Inventory, Cr Goods received not invoiced (2050).
 * Orders and drafts never post. If the feed does supply tax/paid (not_recorded false), VAT, payable and payment are split out.
 */
export function purchaseToEntry(p) {
  if (p.kind === 'order' || p.status === 'draft' || p.status === 'cancelled') throw new Skip('not_a_receipt');
  const value = sum(p.lines || [], (l) => int(l.received_qty ?? 0, 'received_qty') * int(l.unit_cost ?? 0, 'unit_cost'));
  if (value <= 0) throw new Skip('nothing_received');
  const recorded = p.not_recorded === false && p.tax != null && p.paid != null;
  const lines = [{ account: '1200', debit: value }];
  const memo = `Tillpoint goods receipt ${p.number ?? p.id} from ${p.supplier ?? 'supplier'}`;
  if (!recorded) {
    lines.push({ account: '2050', credit: value });
  } else {
    const tax = int(p.tax, 'tax'), paid = int(p.paid, 'paid'), total = value + tax;
    if (paid > total) throw new Error('paid exceeds total');
    if (tax) lines.push({ account: '1300', debit: tax });
    if (paid) lines.push({ account: METHOD_ACCOUNT[p.paid_method || 'cash'] ?? '1000', credit: paid });
    if (total - paid) lines.push({ account: '2000', credit: total - paid });
  }
  return { date: p.date, memo, source: `tillpoint:receipt:${p.id}`, lines };
}

const handlers = {
  async customers(db, c, now) {
    if (c.deleted) { await db.run('DELETE FROM customers WHERE tillpoint_id = ?', [String(c.id)]); return 'applied'; }
    await db.run(`INSERT INTO customers (tillpoint_id,name,phone,email,synced_at) VALUES (?,?,?,?,?)
      ON CONFLICT(tillpoint_id) DO UPDATE SET name=excluded.name, phone=excluded.phone, email=excluded.email, synced_at=excluded.synced_at`,
      [String(c.id), c.name, c.phone ?? null, c.email ?? null, now]);
    return 'applied';
  },
  async stock(db, s, now) {
    const w = await warehouseFor(db, s.warehouse ?? 'MAIN', await branchFor(db, s.branch));
    if (s.deleted) { await db.run('DELETE FROM stock_levels WHERE warehouse_id = ? AND sku = ?', [w, String(s.sku)]); return 'applied'; }
    await db.run(`INSERT INTO stock_levels (warehouse_id,sku,name,qty,unit_cost,synced_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT(warehouse_id,sku) DO UPDATE SET name=excluded.name, qty=excluded.qty, unit_cost=excluded.unit_cost, synced_at=excluded.synced_at`,
      [w, String(s.sku), s.name, int(s.qty, 'qty'), int(s.unit_cost ?? 0, 'unit_cost'), now]);
    return 'applied';
  },
  async purchases(db, p) {
    const e = purchaseToEntry(p);
    const r = await postEntry(db, { ...e, branchId: await branchFor(db, p.branch) });
    return r.duplicate ? 'duplicate' : 'applied';
  },
  async sales(db, s, now, opts) {
    const source = `tillpoint:sale:${s.id}`;
    if (s.deleted || s.status === 'void') {
      // A sale voided after it was posted is reversed, once. A void that was never posted does nothing.
      const posted = await db.get('SELECT id FROM journal_entries WHERE source = ?', [source]);
      if (!posted) throw new Skip('void_not_posted');
      if (await db.get('SELECT 1 AS x FROM journal_entries WHERE reverses = ?', [posted.id])) return 'duplicate';
      await reverseEntry(db, posted.id, (s.updated_at || now).slice(0, 10), `Void of Tillpoint sale ${s.number ?? s.id}`);
      return 'applied';
    }
    const e = saleToEntry(s, opts);
    const r = await postEntry(db, { ...e, branchId: await branchFor(db, s.branch) });
    return { status: r.duplicate ? 'duplicate' : 'applied', costUnknown: e.costUnknown };
  },
};

/**
 * The ledger must hold the stock Tillpoint says exists. Stock arrives as levels, so without this
 * the balance sheet shows no inventory at all while the shelves are full.
 *
 * Only the difference between Tillpoint's valuation and account 1200 is posted, never the total,
 * so it can never double count: a sale's COGS lowers the ledger by the same cost it lowers the
 * stock value, and a goods receipt raises both. The other side goes to owner's equity, not to a
 * P&L account, because opening stock is a position, not this month's profit or loss.
 */
export async function reconcileInventoryValue(db, { now = new Date().toISOString(), branchId = null } = {}) {
  const target = Number((await db.get('SELECT COALESCE(SUM(qty * unit_cost), 0) AS v FROM stock_levels')).v) || 0;
  const held = Number((await db.get("SELECT COALESCE(SUM(debit - credit), 0) AS v FROM journal_lines WHERE account_code = '1200'")).v) || 0;
  const delta = target - held;
  if (!delta) return { target, held, delta: 0, posted: false };
  const lines = delta > 0
    ? [{ account: '1200', debit: delta }, { account: '3000', credit: delta }]
    : [{ account: '3000', debit: -delta }, { account: '1200', credit: -delta }];
  // Callers may pass a clock label instead of a timestamp (tests do), so fall back to today.
  const date = /^\d{4}-\d{2}-\d{2}/.test(String(now || '')) ? String(now).slice(0, 10) : new Date().toISOString().slice(0, 10);
  const result = await postEntry(db, {
    date,
    memo: `Opening inventory value from Tillpoint (${delta > 0 ? 'increase' : 'decrease'})`,
    branchId,
    source: `tillpoint:stock-value:${target}:${held}`,
    lines
  });
  return { target, held, delta, posted: !result.duplicate, entryId: result.id };
}

/**
 * Pull everything new from Tillpoint. Safe to re-run: postings use source keys, upserts are idempotent.
 * A bad record is skipped and reported; it never blocks the rest.
 */
export async function syncAll(db, source, { now = new Date().toISOString(), resources = RESOURCES, includeSandbox = false } = {}) {
  const report = {};
  for (const res of resources) {
    const r = (report[res] = { fetched: 0, applied: 0, duplicates: 0, skipped: {}, cost_unknown_lines: 0, errors: [] });
    let cursor = (await db.get('SELECT cursor FROM sync_state WHERE resource = ?', [res]))?.cursor ?? null;
    for (let guard = 0; guard < 10000; guard++) {
      const page = await source(res, cursor);
      for (const item of page.items || []) {
        r.fetched++;
        try {
          let out = await db.tx((t) => handlers[res](t, item, now, { includeSandbox }));
          if (typeof out === 'object') { r.cost_unknown_lines += out.costUnknown; out = out.status; }
          if (out === 'duplicate') r.duplicates++; else r.applied++;
        } catch (e) {
          if (e instanceof Skip) r.skipped[e.reason] = (r.skipped[e.reason] || 0) + 1;
          else r.errors.push({ id: item.id, error: e.message });
        }
      }
      if (page.next_cursor) {
        cursor = page.next_cursor;
        await db.run(`INSERT INTO sync_state (resource,cursor,last_run) VALUES (?,?,?) ON CONFLICT(resource) DO UPDATE SET cursor=excluded.cursor,last_run=excluded.last_run`, [res, cursor, now]);
      }
      if (!page.has_more) break;
    }
  }
  if (resources.includes('stock')) report.inventory_value = await reconcileInventoryValue(db, { now });
  return report;
}
