import { openDb } from '../src/db.js';
import { seedCoa } from '../src/coa.js';
export async function freshDb() { const db = await openDb(':memory:'); await seedCoa(db); return db; }

// In-memory stand-in for the Tillpoint export API, paginated like the real contract.
export function mockSource(data, pageSize = 2) {
  return async (resource, cursor) => {
    const all = data[resource] || [];
    const start = cursor ? Number(cursor) : 0;
    const items = all.slice(start, start + pageSize);
    const end = start + items.length;
    return { items, next_cursor: String(end), has_more: end < all.length };
  };
}
