# Ledgerline

Separate ERP core that links to Tillpoint. Node 22+, one dependency (`@libsql/client`, same driver as Tillpoint).

Includes: Arabic RTL screens (dashboard, trial balance, P&L, journal, branches and warehouses, sync), Egyptian retail chart of accounts, immutable double-entry ledger with reversals, branches and warehouses, Tillpoint sync that posts journal entries idempotently, REST API.
Next: payroll, then a demo e-invoice (real e-invoicing needs the owner's tax registration).

## Run
`npm install && npm test`, then `npm start`.

## Sign in
Open the app, fill `SETUP_TOKEN`, a name, the admin email and a password (10+ characters) to create the first account. After that the screen is a normal email and password login: `POST /api/auth/login` returns a signed session token, sent as `Authorization: Bearer <token>`. Passwords are stored as scrypt hashes. Machine integrations can keep using `x-api-key` with `API_KEY`.

Env:
- `DATABASE_URL` libSQL URL, e.g. `libsql://<db>.turso.io` (persistent, use this on Render). Defaults to `file:ledgerline.db` (local only, lost on ephemeral hosts).
- `DATABASE_AUTH_TOKEN` for a remote libSQL database.
- `AUTH_SECRET` signs the login session tokens. Set it in production.
- Accounts sign in with email and password (scrypt hashes).
- `SETUP_TOKEN` one-time token that allows creating the first admin account (`POST /api/setup`). After the first account exists the route refuses to run again.
- `API_KEY` optional machine key for integrations (sent as `x-api-key`). Screens use a username and password, not the key.
- `TILLPOINT_URL`, `TILLPOINT_API_KEY` for the sync (`/api/export/v1/...`).
- `PORT` (default 3100).

Demo data: `DATABASE_URL=file:demo.db node scripts/demo-seed.js`.
Money is integer piastres everywhere. Contract: docs/TILLPOINT_EXPORT_CONTRACT.md
