import { createClient } from '@libsql/client';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  password_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS accounts (
  code TEXT PRIMARY KEY, name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('asset','liability','equity','revenue','expense')),
  name_ar TEXT, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS branches (
  id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  tillpoint_ref TEXT UNIQUE, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS warehouses (
  id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  branch_id INTEGER REFERENCES branches(id), active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS journal_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, memo TEXT NOT NULL DEFAULT '',
  branch_id INTEGER REFERENCES branches(id), source TEXT UNIQUE,
  reverses INTEGER REFERENCES journal_entries(id), created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS journal_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT, entry_id INTEGER NOT NULL REFERENCES journal_entries(id),
  account_code TEXT NOT NULL REFERENCES accounts(code),
  debit INTEGER NOT NULL DEFAULT 0 CHECK (debit >= 0), credit INTEGER NOT NULL DEFAULT 0 CHECK (credit >= 0),
  CHECK ((debit = 0) <> (credit = 0)));
CREATE TABLE IF NOT EXISTS customers (
  tillpoint_id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT, email TEXT, synced_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS stock_levels (
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id), sku TEXT NOT NULL, name TEXT NOT NULL,
  qty INTEGER NOT NULL, unit_cost INTEGER NOT NULL DEFAULT 0, synced_at TEXT NOT NULL,
  PRIMARY KEY (warehouse_id, sku));
CREATE TABLE IF NOT EXISTS sync_state (resource TEXT PRIMARY KEY, cursor TEXT, last_run TEXT);
CREATE TRIGGER IF NOT EXISTS lines_no_update BEFORE UPDATE ON journal_lines BEGIN SELECT RAISE(ABORT, 'journal lines are immutable'); END;
CREATE TRIGGER IF NOT EXISTS lines_no_delete BEFORE DELETE ON journal_lines BEGIN SELECT RAISE(ABORT, 'journal lines are immutable'); END;
CREATE TRIGGER IF NOT EXISTS entries_no_update BEFORE UPDATE ON journal_entries BEGIN SELECT RAISE(ABORT, 'journal entries are immutable'); END;
CREATE TRIGGER IF NOT EXISTS entries_no_delete BEFORE DELETE ON journal_entries BEGIN SELECT RAISE(ABORT, 'journal entries are immutable'); END;
`;

/** Thin async wrapper over a libSQL client or an open transaction. Rows come back as plain objects. */
export class Db {
  constructor(exec, { client = null, trx = null, depth = 0 } = {}) { this._exec = exec; this.client = client; this.trx = trx; this.depth = depth; }
  async _rows(sql, args = []) {
    const r = await this._exec(sql, args);
    const rows = r.rows.map((row) => Object.fromEntries(r.columns.map((c, i) => [c, typeof row[i] === 'bigint' ? Number(row[i]) : row[i]])));
    return { rows, lastId: r.lastInsertRowid == null ? null : Number(r.lastInsertRowid), changes: r.rowsAffected };
  }
  async all(sql, args) { return (await this._rows(sql, args)).rows; }
  async get(sql, args) { return (await this._rows(sql, args)).rows[0]; }
  async run(sql, args) { const { lastId, changes } = await this._rows(sql, args); return { lastId, changes }; }
  /** Run fn(db) atomically. Nested calls use savepoints. */
  async tx(fn) {
    if (this.trx) {
      const sp = `sp${++this.depth}`;
      await this._exec(`SAVEPOINT ${sp}`, []);
      try { const r = await fn(this); await this._exec(`RELEASE ${sp}`, []); return r; }
      catch (e) { await this._exec(`ROLLBACK TO ${sp}`, []); await this._exec(`RELEASE ${sp}`, []); throw e; }
    }
    const t = await this.client.transaction('write');
    const child = new Db((sql, args) => t.execute({ sql, args }), { trx: t });
    try { const r = await fn(child); await t.commit(); return r; }
    catch (e) { try { await t.rollback(); } catch {} throw e; }
    finally { t.close(); }
  }
}

/**
 * url: ':memory:' | 'file:ledger.db' | 'libsql://...turso.io' (with authToken). Same libSQL driver as Tillpoint.
 */
export async function openDb(url = ':memory:', authToken) {
  const client = createClient({ url: url === ':memory:' ? 'file::memory:' : url, authToken });
  const db = new Db((sql, args) => client.execute({ sql, args }), { client });
  await client.executeMultiple(SCHEMA);
  // Older installs created users before the email column existed.
  try { await client.execute('ALTER TABLE users ADD COLUMN email TEXT'); } catch { /* column already there */ }
  return db;
}
