# Restock v2: Access Matrix (RLS)

**Who can read (R) or write (W) what.** "fn" means writes happen only through a validated server function, with no direct table write. Every write policy checks a role or permission. **No write policy uses `true`.** "Home" means the user's home station only.

EMTs have no login, so the **EMT column is the `anon` role**. An FTO without a sign-in is also anon.

| Table / function | anon (EMT) | FTO | Supervisor | Admin | Director |
|---|---|---|---|---|---|
| `regions` | R | R | R | R W | R |
| `public_locations` view (active, picker columns) | R | R | R | R | R |
| `locations` (all columns, inactive too) | — | R (no hub) | R | R W | R |
| `categories` | — | R | R | R W (fn) | R |
| `public_items` view (active, picker columns) | R | R | R | R | R |
| `items` (all columns) | — | R | R | R W | R |
| `par_overrides` | — | R home | R | R W | R |
| `station_needs()` (PAR gap + open requests, by station) | — | — | R | R | R |
| `app_settings` | — | R | R | R W | R |
| `app_users` | — | R self | R self + names of all | R W (fn) | R |
| `role_permissions` | — | R | R | R W | R |
| `stock_events` (raw ledger, who used what) | — | — | R | R | R |
| `stock_events` insert | fn `submit_usage` | fn `submit_usage` | fn (all stock functions) | fn | — |
| `stock_events` update / delete | — | — | — | — | — (blocked by a trigger too) |
| `stock_levels()` (on-hand, last counted, PAR) | — | R home | R | R | R |
| `batches` | — | — | R | R | R |
| `needs` / `open_needs()` | — | — | R W (fn) | R W (fn) | R |
| `feedback` | W (fn) | W (fn) | W (fn) | R W | W (fn) |
| `config_changes` | — | — | — | R | R |
| `submission_guard` | — | — | — | — | — (functions only) |
| `import_roster`, `admin_*` | — | — | — | fn | — |
| `void_event` | — | — | fn | fn | — |
| CSV export (reads) | — | — | — | R | R |

**How each column is enforced:**
- **Role** comes from `app_users.role` via `auth.uid()`, never from a JWT claim or user metadata.
- **Permissions** come from `role_permissions`. Changing a cell for FTO means changing one row, not code.
- **Inactive users** count as having no role, even if their sign-in still works.
- **Org scoping:** every policy also checks that the row's `organization_id` matches the caller's organization.

**How it's tested:** `npm run test:rls` signs in as each role, plus anon. It tries every cell above (a read, an insert, an update and a delete where they apply) and prints a pass/fail grid. A "pass" means the outcome matched this table: allowed where allowed, refused where refused. See `TEST-PLAN.md`.
