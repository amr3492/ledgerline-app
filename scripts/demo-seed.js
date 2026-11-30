// Fills a database with demo data through the real sync path. Usage: DATABASE_URL=file:demo.db node scripts/demo-seed.js
import { openDb } from '../src/db.js';
import { seedCoa } from '../src/coa.js';
import { syncAll } from '../src/sync.js';
import { postEntry } from '../src/ledger.js';
import { addBranch, addWarehouse } from '../src/org.js';
const db = await openDb(process.env.DATABASE_URL || 'file:demo.db');
await seedCoa(db);
await addBranch(db, { code: 'CAI', name: 'فرع القاهرة', tillpointRef: 'cairo' });
await addBranch(db, { code: 'ASY', name: 'فرع أسيوط', tillpointRef: 'assiut' });
const L = (m, a) => ({ method: m, amount: a, payment_mode: 'live' });
const data = {
  customers: [{ id: 'c1', name: 'منى أحمد' }, { id: 'c2', name: 'علي حسن' }],
  stock: [{ warehouse: 'W1', branch: 'cairo', sku: 'A1', name: 'شاي', qty: 120, unit_cost: 4500 }, { warehouse: 'W2', branch: 'assiut', sku: 'B1', name: 'سكر', qty: 300, unit_cost: 2800 }],
  purchases: [{ id: 'receipt:1', kind: 'receipt', status: 'received', date: new Date().toISOString().slice(0, 10), branch: 'cairo', supplier: 'النيل للتوريدات', number: 'PO-1', not_recorded: true, lines: [{ sku: 'A1', received_qty: 100, unit_cost: 4500 }] }],
  sales: [
    { id: 'sale:1', number: 'S-1', created_at: new Date().toISOString(), branch: 'cairo', type: 'sale', status: 'completed', total: 114000, tax: 14000, payments: [L('cash', 100000), L('card', 14000)], lines: [{ sku: 'A1', qty: 20, unit_cost: 4500, cost_known: true }] },
    { id: 'sale:2', number: 'S-2', created_at: new Date().toISOString(), branch: 'assiut', type: 'sale', status: 'completed', total: 57000, tax: 7000, payments: [L('cash', 57000)], lines: [{ sku: 'B1', qty: 10, unit_cost: 2800, cost_known: true }] },
    { id: 'return:1', original_sale_id: 'sale:1', number: 'R-1', created_at: new Date().toISOString(), branch: 'cairo', type: 'return', status: 'completed', total: 11400, tax: 1400, payments: [L('cash', 11400)], lines: [{ sku: 'A1', qty: 2, unit_cost: 4500, cost_known: true }] },
  ],
};
const src = async (res, cursor) => ({ items: cursor ? [] : data[res], next_cursor: '1', has_more: false });
console.log(JSON.stringify(await syncAll(db, src)));
await postEntry(db, { date: new Date().toISOString().slice(0, 10), memo: 'إيجار الشهر', lines: [{ account: '5100', debit: 500000 }, { account: '1000', credit: 500000 }] });
