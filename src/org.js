export async function addBranch(db, { code, name, tillpointRef = null }) {
  return (await db.run('INSERT INTO branches (code,name,tillpoint_ref) VALUES (?,?,?)', [code, name, tillpointRef])).lastId;
}
export async function addWarehouse(db, { code, name, branchId = null }) {
  return (await db.run('INSERT INTO warehouses (code,name,branch_id) VALUES (?,?,?)', [code, name, branchId])).lastId;
}
export const listBranches = (db) => db.all('SELECT * FROM branches ORDER BY code');
export const listWarehouses = (db) => db.all('SELECT w.*, b.name AS branch_name FROM warehouses w LEFT JOIN branches b ON b.id = w.branch_id ORDER BY w.code');

/** Stock value per warehouse in piastres. */
export const stockValuation = (db) => db.all(`
  SELECT w.id AS warehouse_id, w.code, w.name, COALESCE(SUM(s.qty * s.unit_cost),0) AS value, COALESCE(SUM(s.qty),0) AS units
  FROM warehouses w LEFT JOIN stock_levels s ON s.warehouse_id = w.id GROUP BY w.id ORDER BY w.code`);
