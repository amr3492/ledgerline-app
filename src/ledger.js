const isInt = (n) => Number.isInteger(n);

export async function addAccount(db, { code, name, type, name_ar = null }) {
  await db.run('INSERT INTO accounts (code,name,type,name_ar) VALUES (?,?,?,?)', [code, name, type, name_ar]);
}

/**
 * Post a balanced journal entry. lines: [{account, debit?, credit?}] in integer piastres.
 * source: optional idempotency key; posting the same source twice returns the first entry.
 */
export async function postEntry(db, { date, memo = '', branchId = null, source = null, reverses = null, lines }) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(date || '')) throw new Error('date must be YYYY-MM-DD');
  if (!Array.isArray(lines) || lines.length < 2) throw new Error('an entry needs at least two lines');
  let d = 0, c = 0;
  for (const l of lines) {
    const debit = l.debit ?? 0, credit = l.credit ?? 0;
    if (!isInt(debit) || !isInt(credit)) throw new Error('amounts must be integer piastres');
    if (debit < 0 || credit < 0) throw new Error('amounts cannot be negative');
    if ((debit === 0) === (credit === 0)) throw new Error('each line needs exactly one of debit or credit');
    d += debit; c += credit;
  }
  if (d !== c) throw new Error(`entry is not balanced: debit ${d} vs credit ${c}`);
  return db.tx(async (t) => {
    if (source) {
      const ex = await t.get('SELECT id FROM journal_entries WHERE source = ?', [source]);
      if (ex) return { id: ex.id, duplicate: true };
    }
    const info = await t.run('INSERT INTO journal_entries (date,memo,branch_id,source,reverses) VALUES (?,?,?,?,?)', [date.slice(0, 10), memo, branchId, source, reverses]);
    for (const l of lines) {
      const acc = await t.get('SELECT active FROM accounts WHERE code = ?', [l.account]);
      if (!acc) throw new Error(`unknown account ${l.account}`);
      if (!acc.active) throw new Error(`account ${l.account} is inactive`);
      await t.run('INSERT INTO journal_lines (entry_id,account_code,debit,credit) VALUES (?,?,?,?)', [info.lastId, l.account, l.debit ?? 0, l.credit ?? 0]);
    }
    return { id: info.lastId, duplicate: false };
  });
}

/** Reverse an entry by posting the mirror image. Entries are never edited. */
export async function reverseEntry(db, id, date, memo) {
  const e = await db.get('SELECT * FROM journal_entries WHERE id = ?', [id]);
  if (!e) throw new Error('entry not found');
  if (await db.get('SELECT 1 AS x FROM journal_entries WHERE reverses = ?', [id])) throw new Error('entry already reversed');
  const lines = (await db.all('SELECT account_code, debit, credit FROM journal_lines WHERE entry_id = ?', [id]))
    .map((l) => ({ account: l.account_code, debit: l.credit, credit: l.debit }));
  return postEntry(db, { date, memo: memo || `Reversal of #${id}`, branchId: e.branch_id, reverses: id, lines });
}

export async function getEntry(db, id) {
  const e = await db.get('SELECT * FROM journal_entries WHERE id = ?', [id]);
  if (!e) return null;
  e.lines = await db.all('SELECT account_code, debit, credit FROM journal_lines WHERE entry_id = ? ORDER BY id', [id]);
  return e;
}

/** Recent entries with their lines, newest first. */
export async function listEntries(db, { limit = 50, before = Number.MAX_SAFE_INTEGER } = {}) {
  const es = await db.all(`SELECT e.*, b.name AS branch_name,
      (SELECT r.id FROM journal_entries r WHERE r.reverses = e.id) AS reversed_by
    FROM journal_entries e LEFT JOIN branches b ON b.id = e.branch_id WHERE e.id < ? ORDER BY e.id DESC LIMIT ?`, [before, Math.min(limit, 200)]);
  for (const e of es) {
    e.lines = await db.all(`SELECT l.account_code, a.name AS account_name, a.name_ar AS account_name_ar, l.debit, l.credit
      FROM journal_lines l JOIN accounts a ON a.code = l.account_code WHERE l.entry_id = ? ORDER BY l.id`, [e.id]);
  }
  return es;
}

/** Trial balance, optionally to a date and for one branch. */
export async function trialBalance(db, { to = null, branchId = null } = {}) {
  const rows = await db.all(`
    SELECT a.code, a.name, a.name_ar, a.type,
           COALESCE(SUM(l.debit),0) AS debit, COALESCE(SUM(l.credit),0) AS credit
    FROM accounts a
    LEFT JOIN (SELECT l.account_code, l.debit, l.credit FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
               WHERE (? IS NULL OR e.date <= ?) AND (? IS NULL OR e.branch_id = ?)) l ON l.account_code = a.code
    GROUP BY a.code ORDER BY a.code`, [to, to, branchId, branchId]);
  const out = rows.map((r) => ({ ...r, balance: r.debit - r.credit }));
  const totalDebit = out.reduce((s, r) => s + r.debit, 0);
  const totalCredit = out.reduce((s, r) => s + r.credit, 0);
  return { rows: out, totalDebit, totalCredit, balanced: totalDebit === totalCredit };
}

/** Profit and loss for a date range. Revenue is credit-normal, expense debit-normal. */
export async function profitAndLoss(db, { from, to, branchId = null }) {
  const rows = await db.all(`
    SELECT a.code, a.name, a.name_ar, a.type, SUM(l.debit) AS debit, SUM(l.credit) AS credit
    FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.code = l.account_code
    WHERE a.type IN ('revenue','expense') AND e.date >= ? AND e.date <= ? AND (? IS NULL OR e.branch_id = ?)
    GROUP BY a.code ORDER BY a.code`, [from, to, branchId, branchId]);
  let revenue = 0, expense = 0;
  const lines = rows.map((r) => {
    const amount = r.type === 'revenue' ? r.credit - r.debit : r.debit - r.credit;
    if (r.type === 'revenue') revenue += amount; else expense += amount;
    return { code: r.code, name: r.name, name_ar: r.name_ar, type: r.type, amount };
  });
  return { lines, revenue, expense, netIncome: revenue - expense };
}
