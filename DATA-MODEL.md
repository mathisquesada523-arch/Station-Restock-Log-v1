# Restock v2: Data Model

Status: **draft for Approval Gate 1.** Every table is explained in plain English. The SQL will live in `supabase/migrations/` in the new Supabase project (see §9).

## 1. The big idea: a ledger, not a stock table

The old app kept a "current count" row per item and overwrote it, so history was lost and two people could overwrite each other.

v2 never stores "how many are on the shelf" as a number someone edits. It stores **events**, like a bank statement:

| Event | Plain English | Effect on stock |
|---|---|---|
| `count` | "I counted 12 on the shelf at Station 32" | **Sets** Station 32 to 12, as a new baseline |
| `usage` | "EMT 70044 used 2 from Station 32" | Station 32 −2 |
| `transfer` | "Supervisor moved 6 from Station 31 to Station 32" | Station 31 −6, Station 32 +6 |
| `delivery_received` | "Vendor delivered 100 to the Hub" | Hub +100 |
| `adjustment` | "Correction: void that usage of 2" | Signed: +2 or −n, always points to the event it corrects |

**On-hand** for one item at one location = the most recent `count` + every event after that count which touched that location. If there has never been a count, it starts at 0.

**Why this is good:**
- History is never lost.
- Two supervisors can't overwrite each other, because they just add events.
- "Who restocked what and when" falls out for free.
- Exports are trustworthy.
- An offline queue can be added later, because events are append-only.

**Ordering rule:** events are ordered by `occurred_at`, then by `id`. A usage that happened before a count is already inside that count, so it doesn't subtract again. See OQ-8 for the end-of-shift batch edge case.

## 2. Tables

Every core table has `organization_id uuid not null`, defaulted to the one seeded organization. It's not shown in the UI. All times are `timestamptz`, stored in UTC.

### Reference data

**`organizations`**: `id`, `name`. One row in v1.

**`regions`**: `id`, `organization_id`, `code` (1–4), `name` (West, South, Central, Bayshore), `sort_order`.

**`locations`**: the hub and the stations.
- Columns: `id`, `organization_id`, `type` (`hub` | `main` | `sub`), `station_number` (int, nullable for the hub), `name` ("Station 32", "Hub"), `region_id` (null for the hub), `parent_location_id` (a sub's main), `ambulance_count` (int ≥ 0), `active`, `unconfirmed` (bool, which shows the UNCONFIRMED badge), `sort_order`.
- **Rules:** a sub must have a main parent in the same region, and only one active main per region.
- Dec 14, 2026 (owner): Station 11 IS the hub, named "Station 11 / Freehold" (`type = hub`, `station_number = 11`, no region). Station 12 is the West main. The hub is left out of `public_locations()` and hidden from FTOs by RLS.

**`categories`** (added Dec 14, 2026): `id`, `organization_id`, `name` (unique per org, case-insensitive), `sort_order`. `items.category` is a foreign key to (`organization_id`, `name`) with `ON UPDATE CASCADE`, so renaming a category renames it on every item at once. Admins change it only through `admin_save_category` / `admin_delete_category` (which moves items first). Audited in `config_changes`.

**`items`**:
- Columns: `id`, `organization_id`, `name`, `category`, `unit` (default `each`), `pack_note` ("box of 50"), `tracks_expiry`, `par_per_ambulance` (numeric ≥ 0), `main_station_buffer` (numeric ≥ 0), `usage_flag_qty` (a line above this is flagged; nullable means the org default applies), `active`, `sort_order`, `legacy_names` (text[], for the import).
- Never deleted once it has events. Deactivating it hides it from pickers.

**`par_overrides`**: `location_id`, `item_id`, `par` (int ≥ 0), `updated_by`, `updated_at`, with primary key (`location_id`, `item_id`). An admin override wins over the default formula. Removing the row goes back to the default. This is configuration, not stock, so editing is fine. Each change is logged in `config_changes`.

**`app_settings`** (one row per org):
- `recount_warning_hours` (48)
- `expiry_warning_days` (60)
- `usage_hard_max_per_line` (100)
- `default_usage_flag_qty` (20)
- rate limits: `max_submissions_per_badge_per_hour` (12) and `max_submissions_per_device_per_hour` (30)
- `timezone` ('America/New_York')

### People and roles

**`app_users`**: the roster. Users can't edit it; only admins write it, through `import_roster` and `admin_update_user`.
- Columns: `id`, `organization_id`, `badge` (text, unique per org), `display_name`, `role` (`emt` | `fto` | `supervisor` | `admin` | `director`), `email` (required for supervisor and up), `auth_user_id` (links to `auth.users`, nullable), `home_location_id` (used for FTO stock access), `active`, `created_at`, `deactivated_at`.

**`role_permissions`**: `role`, `permission`, with primary key (`role`, `permission`). This is how "FTO permissions are easy to change": an admin toggles rows instead of anyone editing code.

| Permission | Means | Default roles |
|---|---|---|
| `stock.read_home` | See on-hand for your home station | fto, supervisor, admin, director |
| `stock.read_all` | See on-hand for every location | supervisor, admin, director |
| `logs.read_all` | See usage logs and the ledger | supervisor, admin, director |
| `walkthrough.write` | Counts, needs, transfers, hub count, deliveries | supervisor, admin |
| `events.void` | Void or adjust events | supervisor, admin |
| `admin.manage` | Items, PAR, locations, users, settings, permissions | admin |
| `feedback.manage` | Read and change feedback status | admin |
| `export.csv` | CSV exports | admin, director |
| `dashboard.director` | Director analysis screens | director, admin |

**Helpers:** `current_app_user()` and `has_permission(text)` are `SECURITY DEFINER` functions. They look up the caller through `auth.uid()` → `app_users.auth_user_id` and only count active users. RLS policies call them.

**Linking sign-ins:** when an invited supervisor first signs in, a trigger on `auth.users` links them by email to their `app_users` row. A sign-in with an email that isn't on the roster gets no role and sees nothing.

### The ledger

**`stock_events`**: immutable. There is no UPDATE or DELETE grant, and a trigger raises an error if either is attempted, even by the table owner through the API.

| Column | Notes |
|---|---|
| `id` | bigint identity, which also breaks ties within the same `occurred_at` |
| `organization_id` | |
| `event_type` | `usage`, `count`, `transfer`, `delivery_received`, `adjustment` |
| `item_id` | |
| `location_id` | where the effect lands: the station for usage, count and adjustment; the hub, normally, for deliveries; the destination for transfers |
| `from_location_id` | transfers only: the source |
| `quantity` | int. For `count` it's the counted value (≥ 0). For `usage`, `transfer` and `delivery_received` it's a positive amount (> 0). For `adjustment` it's a signed delta (≠ 0). |
| `occurred_at` | when it happened (defaults to now) |
| `recorded_at` | when the server got it (always now) |
| `actor_user_id` | `app_users.id`. For an EMT, the user matched by badge. |
| `batch_id` | groups one submission, walkthrough, count session or delivery |
| `need_id` | a transfer that fills a need |
| `corrects_event_id` | an adjustment or void that points at the original |
| `expiry_date` | optional, for counts and deliveries of `tracks_expiry` items |
| `flagged`, `flag_reason` | outlier, check-this, and so on |
| `note` | |
| `device_label` | an anonymous device id from localStorage, plus the user agent, for EMT submissions |

**`batches`**: one row per submission, walkthrough, count session, transfer run or delivery.
- Columns: `id`, `type`, `location_id`, `actor_user_id`, `started_at`, `finished_at`, `client_submission_id` (unique, which stops double-submits on a flaky connection), `device_label`, `note`.
- The hub count is one session, so a Monday-night count that runs past midnight is still a single session.

**`needs`**: what a station asked for during a walkthrough. Needs don't change stock, so they aren't ledger events.
- Columns: `id`, `location_id`, `item_id`, `quantity_needed`, `source` (`entered` | `computed_from_par`), `created_by`, `created_at`, `cancelled_at`, `cancelled_by`.
- **Filled** = the sum of the transfer events that point at the need. **Remaining** = needed − filled, shown as "open" while above 0. Nothing is overwritten.

**`feedback`**: `id`, `organization_id`, `message`, `category` (`problem` | `idea`), `page`, `device_info`, `badge` or `user_id`, `status` (`new` | `seen` | `fixed`), `created_at`, `status_changed_by`, `status_changed_at`.

**`config_changes`**: an audit trail for admin edits to items, PAR, locations, users, settings and permissions. It stores who, when, which table, the row, and the before and after (jsonb).

**`submission_guard`**: rate-limit bookkeeping for anonymous functions. It stores the badge, device label, function and timestamp. Only the functions can read or write it, and rows older than 1 day are pruned.

## 3. Calculations (SQL functions, one source of truth)

- `on_hand(location, item)` and the set-returning `stock_levels(location default null)` return:
  - `on_hand`
  - `last_count_at`, `last_count_by`
  - `last_restock_at`, `last_restock_by`
  - `par`, `shortfall` (= greatest(PAR − on-hand, 0))
  - `check_flag` (true when on-hand < 0, or the latest count came after a large unexplained drop)

  These are `SECURITY DEFINER` and check `has_permission` inside. That lets an FTO see stock numbers for their home station without being able to read the raw logs (who used what).
- `effective_par(location, item)` = the override if one exists, otherwise `ceil(par_per_ambulance × ambulance_count + (type = 'main' ? main_station_buffer : 0))`. For the hub: the override, otherwise the sum of `effective_par` over the active non-hub locations (OQ-6).
- `open_needs(location default null)`: for each need, the needed, filled, remaining and age, plus a computed need (PAR − on-hand) for items that have no entered need.
- `hub_order_suggestion()`: per item, (the hub's target PAR + the stations' open remaining needs) − hub on-hand. This feeds "What to order" in Slice E.

## 4. Write functions: the only way stock changes

All of these run as `SECURITY DEFINER` with `search_path = ''`. Each one checks the caller and validates every input. Nobody, including signed-in users, has a direct INSERT grant on `stock_events`.

| Function | Who | What it checks |
|---|---|---|
| `submit_usage(badge, location_id, lines[{item_id, qty}], client_submission_id, device_label, occurred_at?)` | anon (EMT) and any signed-in user | The badge exists and is active. The location and items are active. 1 ≤ qty ≤ the hard max. At most 40 lines. Rate limits per badge and per device. The same `client_submission_id` returns the original receipt. A line over the flag threshold is accepted and flagged. Returns a receipt only, never stock. |
| `record_walkthrough(location_id, lines[{item_id, count?, need?, expiry?}], confirm_recount bool)` | `walkthrough.write` | If the location was counted within `recount_warning_hours` and `confirm_recount` is false, it returns a "needs confirm" answer naming who counted and when, and writes nothing. |
| `record_transfer(from_location_id, to_location_id, lines[{item_id, qty, need_id?}])` | `walkthrough.write` | From and to must differ and both be active, and qty > 0. The source can go negative, which is flagged rather than blocked (§4.11 of the spec). |
| `record_hub_count(lines[{item_id, count, expiry?}], session_id?, confirm_recount)` | `walkthrough.write` | Same as the walkthrough count, for the hub, inside one session. |
| `receive_delivery(lines[{item_id, qty, expiry?, note?}], note)` | `walkthrough.write` | qty > 0. Adds to the hub. The app sends the cases × boxes × each maths as each line's note. |
| `void_event(event_id, reason)` | `events.void` | Writes an `adjustment` that reverses a usage, transfer or delivery and points at it. An event can only be voided once. Counts aren't voided; the fix is a new count. |
| `submit_feedback(message, category, page, device_info, badge?)` | anyone | Length limits and a rate limit. |
| `import_roster(rows jsonb, mode)` | `admin.manage` | Upserts by badge, never deletes, reports a row-by-row result, and can deactivate anyone missing from the file if asked. |
| `admin_*` (items, PAR, locations, users, settings, permissions) | `admin.manage` | Writes a `config_changes` row. |
| `admin_save_category`, `admin_delete_category`, `admin_save_item`, `admin_move_items`, `admin_delete_item` | `admin.manage` | Names unique (case-insensitive), lengths, category exists. An item with stock history can't be removed, only deactivated. |
| `admin_set_par(location_id, lines[{item_id, par}])` | `admin.manage` | Whole number 0–100000; `null` clears the override (back to the default). |

## 5. Read access (summary; the full matrix is in `RLS-MATRIX.md`)

- **anon:** the active `locations` and `items`, through `public_locations` and `public_items`, which return only the columns the picker needs. Nothing else.
- **Signed-in, by permission:** see the matrix. Reads of `stock_events`, `needs`, `batches` and `feedback` are gated by `has_permission(...)` in the policies.

## 6. Time

Everything is stored as `timestamptz` (UTC). The UI formats times in `America/New_York` with `Intl.DateTimeFormat`, from the setting. A "Monday night" hub count that runs past midnight stays one session with a start and a finish.

## 7. Room for later (not built in v1)

- **Offline queue:** `client_submission_id` plus `occurred_at` already make submissions safe to replay.
- **Call-volume PAR:** a nullable `par_volume_factor` column on `locations`, unused for now.
- **Multi-agency:** `organization_id` everywhere, with policies already checking that it matches the caller's org.

## 8. Reuse from the legacy app (Step 0 findings)

- **The crew item catalog** in `src/App.jsx`: 83 items in 12 categories, saved to the backup folder as `code-crew-catalog.json`. Its items get merged into the 140-item master list below.
- **The legacy `inventory_items` table**, the "Freehold" bulk inventory. It has **140 active items** in 10 categories, with pack sizes (`base_units_per_bulk`, `base_units_per_inner`). **No item has a PAR set.** This is the master seed list (OQ-15), and the pack sizes become `pack_note`.
- **Legacy data volume** (exported Dec 14, 2026): 17 supply logs, 140 current-count rows, 28 `inventory_counts` rows, and 0 movements.
- **Legacy `supply_logs`:** these are not imported into the v2 ledger. They have no verified badge, and station names are free text. They stay in the backup and can be imported later as "historic usage" if wanted (backlog).
- **Not reused:** the UI code (a 2,300-line single file with inline styles), the open RLS policies, and the hardcoded gate. The tooling is kept: Vite, React, the Windows launcher, the ignore rules, and the offline-test approach.

## 9. Where it lives: a new Supabase project (recommended)

**Recommendation:** a **new Supabase project**, for example `restock-v2`, instead of a new schema in the old one.

**Why:**
- **It keeps the live site safe.** The current site runs on the old project, with open policies and real crew data. A separate project means nothing I build or test can touch that data, which is the brief's hard rule.
- **Its own sign-in users and settings.** Sign-ups get turned off, emails go to the agency, and test accounts never mix with the old app.
- **Separate keys**, so a mistake in one can't leak into the other.
- **Clean cut-over.** When v2 is approved, the old project can be paused (after its export) without affecting v2.

**Cost and limits:**
- Your organization is on the free plan, which allows 2 active projects. You have 1 active (this one) and 2 paused (`quesada-gym`, `out-and-about-app`), so v2 fits.
- Free projects **pause after 7 days without activity** and have **no automatic backups** (see OQ-10 for the fix).

**Who does what:** creating the project is the owner's call. I'll ask for a yes at Gate 1, then do it through the Supabase connector or give exact clicks.

## 10. Oxygen bottles and MOG fills (added Dec 31, 2026)

Bottles are tracked by number in `oxygen_bottles` (D, M and E). Moves live in `oxygen_bottle_moves`. Supervisors mark, move and vendor-swap through functions; the tables themselves stay locked.

Number widths live in one place on each side: `BOTTLE_WIDTH` in `src/lib/bottles.js` and `_bottle_number` in the database. D is 4 digits, M is 3, E is 4 for now (the owner is not sure yet whether E is 3 or 4).

**Tank items:** D, M and E full/empty items are linked by `items.tank_size` and `empty_of` (the empty item points at the full item). Moves and MOG fills look up those items by the bottle's size. If no E tank item exists, the bottle still moves or fills and the count line is skipped, and crews see no E bottle fields. An admin sets this on Supplies, in the Oxygen tank section of an Oxygen Tanks item: Full tank or Empty tank, size D/M/E, and for an empty the full twin. Restock E tanks from Station 32, unit tank. `admin_save_item` accepts `tank_size` and `empty_of`. `public_items()` returns `tank_size` so Log supplies can ask for that size's bottle numbers.

**`oxygen_bottle_fills`** (migration `20261231000100_v2_mog_fill.sql`): one in-house refill on the Mobile Oxygen Generator.
- Columns: `id`, `organization_id`, `bottle_id`, `location_id` (the station the MOG is at), `start_psi`, `end_psi`, `note`, `filled_by`, `filled_at`, `batch_id`.
- RLS on. No direct grants. Reads and writes go through functions only.
- `mog_fill(...)`: supervisors and admins. D, M and E. Blocks expired hydro and bad PSI. Ending PSI below 1800 is allowed.
- `mog_fill_many(p_location_id, p_rows, p_note)`: several fills in one transaction. If any row fails, nothing is saved; each row is reported.
- `mog_fills(...)`: fill history, newest first, display name of who filled.
- `add_oxygen_bottles(p_numbers, p_size, p_material)`: admins add bottles by list or range. Existing numbers are skipped and reported.
- `rename_bottle(p_old, p_new)`: admins change a number. History stays on the same bottle id. The change is written on the bottle history and in `config_changes`.
- Admin Delete for good (`admin_delete_entry`) removes the fill rows for that batch, the same way it already clears bottle moves, so the batch can be deleted. Reverse does not delete the batch, so the fill row stays.
