# Tillpoint Export API, v1

Read-only, versioned feed that Tillpoint exposes. Shared by Ledgerline (ERP), the standalone CRM and any later consumer. One feed, no second variant.

## Base
- Path prefix: `/api/export/v1/` (the ERP client currently calls `/api/export/<resource>`; point it at `v1` once Tillpoint ships). A breaking change means `v2`; `v1` stays up until all consumers move. Additive fields are not breaking: consumers must ignore unknown fields.
- Method: GET only. No writes, ever.
- Auth: `x-api-key: <key>`. Keys are stored hashed in Tillpoint, one key per consumer (ERP, CRM), each with a list of allowed scopes: `export:customers`, `export:sales`, `export:stock`, `export:purchases`. Missing/invalid key: 401. Valid key without the scope: 403. Keys can be revoked individually. Keys are created in Tillpoint admin and shown once.
- Money: integer piastres (EGP x 100). Never floats. Timestamps: ISO 8601 UTC. Ids: strings.

## Pagination
`GET .../<resource>?cursor=<opaque>&limit=<1..500, default 200>`
Response: `{ "items": [...], "next_cursor": "<opaque>", "has_more": true|false }`
Cursor is ordered by `(updated_at, id)` so edited records come back again. Consumers must treat re-delivery as an upsert. `next_cursor` is returned on every page; store it and resume from it.

## Resources
**customers** `{ id, name, phone, email, created_at, updated_at, deleted }`
**sales** `{ id, number, type: "sale"|"return", created_at, updated_at, branch, customer_id, status: "completed"|"void", total, tax, discount, payments: [{method: "cash"|"card"|"wallet"|"bank"|"credit", amount}], lines: [{sku, name, qty, unit_price, unit_cost}] }`
Invariant: sum(payments.amount) = total. `branch` is a stable branch code. Voided sales are delivered with `status: "void"` and consumers must not post them.
**stock** `{ warehouse, branch, sku, name, qty, unit_cost, updated_at }` (current level per warehouse and sku; `warehouse` is a stable code).
**purchases** `{ id, number, date, branch, warehouse, supplier, total, tax, paid, paid_method, lines: [{sku, name, qty, unit_cost}] }`

## Consumers
- Ledgerline: sales, stock, purchases, customers.
- CRM: customers, sales (read for lifetime value and invoice history). Does not need purchases or stock, so its key omits those scopes.

## Amendments agreed with the Tillpoint side (v1)
1. Sale lines carry `unit_cost` (piastres) and `cost_known`. Historical lines: `unit_cost: null, cost_known: false`. The ERP posts revenue but no COGS for those lines and counts them as `cost_unknown_lines`. It never substitutes today's product cost.
2. Returns: ids are namespaced `sale:<id>` / `return:<id>`, returns carry `original_sale_id`, amounts are positive with `type: "return"`. The ERP reverses the sides.
3. Purchases are orders plus goods receipts, not supplier bills. Items carry `kind` (`order`|`receipt`), `status`, and per-line `received_qty`. `tax`, `paid`, `paid_method` are null with `not_recorded: true`. Only a receipt with received quantity posts: Dr Inventory, Cr Goods received not invoiced (2050). Orders, drafts and cancelled items never post. Each receipt has its own id (`receipt:<id>`).
4. Cursors anchor a durable monotonic change sequence, not timestamps. Deleted records arrive as tombstones `{id, deleted: true}`. `updated_at` stays in payloads.
5. Payments carry `payment_mode` (`live`|`sandbox`). A sale with any sandbox payment is not posted unless the ERP is run with includeSandbox. A void sale already posted is reversed once.
