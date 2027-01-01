# Restock v2: Access Matrix (RLS)

**Who can read (R) or write (W) what.** "fn" means writes happen only through a validated server function, with no direct table write. Every write policy checks a role or permission. **No write policy uses `true`.** "Home" means the user's home station only.

Signed-out requests use anon. All four app roles sign in. A job title does not grant access.

| Table / function | Signed out | EMT | FTO | Supervisor | Admin |
|---|---|---|---|---|---|
| `regions` | R | R | R | R | R W |
| `public_locations` view (active, picker columns) | R | R | R | R | R |
| `locations` (all columns, inactive too) | — | — | R (no hub) | R | R W |
| `categories` | — | R | R | R | R W (fn) |
| `public_items` view (active, picker columns) | R | R | R | R | R |
| `items` (all columns) | — | R | R | R | R W |
| `par_overrides` | — | — | R home | R | R W |
| `station_needs()` (PAR gap + open requests, by station) | — | — | — | R | R |
| `app_settings` | — | R | R | R | R W |
| `app_users` | — | R self | R self | R self + names of all | R W (fn) |
| `role_permissions` | — | R | R | R | R W |
| `stock_events` (raw ledger, who used what) | — | — | — | R | R |
| `stock_events` insert | — | fn `submit_usage` | fn `submit_usage` | fn (all stock functions) | fn |
| `stock_events` update / delete | — | — | — | — | — |
| `stock_levels()` (on-hand, last counted, PAR) | — | — | R home | R | R |
| `batches` | — | — | — | R | R |
| `needs` / `open_needs()` | — | — | — | R W (fn) | R W (fn) |
| `feedback` | W (fn) | W (fn) | W (fn) | W (fn) | R W |
| `config_changes` | — | — | — | — | R |
| `submission_guard` | — | — | — | — | — |
| `import_roster`, `admin_*` | — | — | — | — | fn |
| `void_event` | — | — | — | fn | fn |
| CSV export (reads) | — | — | — | — | R |
| `oxygen_bottles` / `oxygen_bottle_moves` | — | — | — | — | — |
| `oxygen_bottles()` / `oxygen_bottle_history()` | — | — | — | R | R |
| `mark_oxygen_bottles` / `move_oxygen_bottles` / `oxygen_vendor_swap` | — | — | — | fn | fn |
| `oxygen_bottle_fills` | — | — | — | — | — |
| `mog_fill()` / `mog_fill_many()` | — | — | — | fn | fn |
| `mog_fills()` | — | — | — | R | R |
| `add_oxygen_bottles()` / `rename_bottle()` | — | — | — | — | fn |

**How each column is enforced:**
- **Role** comes from `app_users.role` via `auth.uid()`, never from a JWT claim or user metadata.
- **Permissions** come from `role_permissions`. Changing a cell for FTO means changing one row, not code.
- **Inactive users** count as having no role, even if their sign-in still works.
- **Org scoping:** every policy also checks that the row's `organization_id` matches the caller's organization.

**How it's tested:** `npm run test:rls` signs in as each role, plus anon. It tries every cell above (a read, an insert, an update and a delete where they apply) and prints a pass/fail grid. A "pass" means the outcome matched this table: allowed where allowed, refused where refused. See `TEST-PLAN.md`.
