# Restock v2: Product Spec

Status: **draft for Approval Gate 1** (Dec 14, 2026). This is the owner's brief, cleaned up. Where I changed or questioned something, the note points to `OPEN-QUESTIONS.md` (OQ-n). Anything not in this spec goes to `BACKLOG.md`.

## 1. What it is

Restock tracks supplies and consumables across one EMS agency. The agency has a hub, 4 main stations, about 7 to 10 sub stations, and 4 regions. Today this runs on pen, paper, spreadsheets, and physical counts.

- **Goal:** a fast beta the agency uses for a few weeks. It includes an in-app way to report problems and suggest improvements.
- **Stack:** React + Vite front end, and Supabase for Postgres, Auth and Row Level Security. It deploys on Netlify and installs as a PWA on phones and GETAC rugged tablets.
- **Later, other agencies:** core tables carry `organization_id`. It is never shown in the UI, and nothing multi-agency is built in v1.

**Out of scope for v1:**
- Patient information (never stored).
- Controlled substances.
- Durable equipment (the agency tracks big assets in D4H).
- Purchasing and vendor management.
- Offline sync. The design leaves room for it later.

## 2. Users and roles

| Role | Count | How they get in | What they can do |
|---|---|---|---|
| EMT | ~200 | No login. Types a badge number (70001–70200 today, growing). | Log supplies used. Read the station and item lists only. Cannot see stock levels or anyone's logs. |
| FTO | 15–20 | Agency email sign-in (OQ-4). Without one, an FTO uses the EMT flow. | Everything an EMT can do, plus read-only stock for their home station. Permissions live in a table, so they're easy to change. |
| Supervisor | 7–10 | Agency email (Supabase Auth) | FTO access, plus station walkthroughs (counts and needs), restocks and transfers, hub counts, receiving deliveries, voiding bad logs, and the review list. Sees stock and logs for all regions. |
| Admin | 2–5 | Agency email | Supervisor access, plus management of items, PAR, stations and users, the admin dashboard, the feedback list, roster import and CSV export. |
| Director | 2–4 | Agency email | Read-only access to everything, plus an analysis dashboard. |

**How roles are enforced:**
- Roles are enforced in the database with Row Level Security, never only in the UI.
- Roles live in `app_users`. Users cannot edit that table, and nothing is read from user-editable auth metadata.
- **EMT access:** EMTs can't write to tables directly. They submit through one validated server function, `submit_usage`. It checks that the badge exists and is active, the station and items are active, and the quantities are sane. It also rate-limits submissions and flags outliers.
- **Roster:** admins import a CSV with badge, name, role, and email (email for supervisor and up). Users are deactivated, never deleted.

**Risk I'm flagging (OQ-1):** badge numbers are sequential and printed on uniforms. Anyone who knows the app URL can submit usage under someone else's badge. The beta reduces the damage with rate limits, outlier flags, device tags, and supervisor voids, but this is not authentication. A short per-EMT PIN or a per-station QR code would close it. That's listed for after the beta.

## 3. Locations

Locations are data, not code. Stations are added and removed often.

- **Regions:** West = 1, South = 2, Central = 3, Bayshore = 4.
- **Station number** = region digit + station index:
  - West: 11, 12
  - South: 21, 22, 23
  - Central: 31, 32, 34, 35
  - Bayshore: 41, 42
- **Location types:**
  - `hub`: one for the agency.
  - `main`: one per region.
  - `sub`: belongs to a parent main.
- **Every location has:** `ambulance_count`, an `active` flag, a region (the hub has none), and, for subs, a `parent_location_id`.
- **Unknown, so seeded as a best guess and marked UNCONFIRMED** on the admin screen until an admin confirms (OQ-2, OQ-3):
  - which station is the main in each region (guess: the lowest number, so 11, 21, 31 and 41)
  - whether the hub has a station number (guess: no, it is "Hub")
  - ambulance counts (guess: 1 each)
- **Restock chain:** hub → main stations → sub stations → ambulances. Supervisors restock subs from their main, then restock the main from the hub. Ambulances aren't tracked as locations in v1.

## 4. Core logic

1. **Items:**
   - Each item has a name, a category, a count unit (each), an optional pack note ("box of 50"), a `tracks_expiry` flag, an active flag, a sort order, and an optional outlier threshold.
   - The seed comes from the existing item list (see `DATA-MODEL.md` §8).
   - Admins can add, edit and deactivate items. An item with history is never hard-deleted.
2. **PAR (target stock) per location per item:**
   - Default = `par_per_ambulance × ambulance_count`, plus `main_station_buffer` if the location is a main.
   - An admin override per location and item replaces the default.
   - Hub PAR is undecided (OQ-6). Until then it defaults to the sum of all active stations' PARs, and admins can override it.
   - There's room for a call-volume factor later (backlog).
3. **The ledger:**
   - Every stock change is an immutable event: `usage`, `count`, `transfer`, `delivery_received`, or `adjustment`.
   - Each event stores who, when, which location(s), which item, the quantity, and a note.
   - Events are never edited or deleted. A correction is a new `adjustment` event that references the original. "Void" is a supervisor action that writes that reversing adjustment.
4. **Counts:**
   - A count **sets** the quantity as a baseline. It never adds.
   - On-hand = the latest count + the events since that count.
   - Every stock screen shows "Last counted: <date/time> by <name>".
   - If the location was counted in the last 48 hours, a confirm step comes first: "Station 32 was counted Mon 11:40 PM by J. Smith. Count again?" The 48 hours is a setting.
5. **EMT usage log (phone-first, one hand, gloves, under 30 seconds):**
   - The flow is: pick the station → add items and quantities → submit.
   - It works for one entry after a call or an end-of-shift batch.
   - The device remembers the last badge and station.
   - Recent and common items come first, with search and big +/− buttons.
   - **Sanity limits:** a line above the item's threshold is accepted but flagged for supervisor review. A hard maximum per line rejects obvious typos such as 500.
   - **Rate limits** apply per badge and per device.
6. **Supervisor walkthrough:**
   - At a station, the supervisor enters a count (on-hand) and/or a "need" quantity per item.
   - The **Needs** view per station shows what to bring: need = PAR − on-hand, or the entered need. It's grouped so a supervisor at the main can load up and go.
   - Each need shows how old it is.
7. **Restock / transfer:**
   - The supervisor fills a station's needs fully or partly, entering the actual quantity.
   - The ledger takes the quantity from the source and adds it to the destination. Any unfilled remainder stays open.
   - Everyone with stock access sees "Restocked by <name> on <date>" per item and station.
   - There's no overstock warning. Showing who restocked what and when is the safeguard.
8. **Hub:**
   - A weekly count, usually Monday night, which can run past midnight. One count session holds all its lines.
   - A "Receive delivery" screen adds arrivals to hub stock.
   - The last hub count and last delivery are shown prominently.
9. **Light expiry:** for items with `tracks_expiry`, a count or delivery can carry an optional expiry date. One simple "Expiring soon" list shows them (default: within 60 days, a setting). Quantity stays the main goal.
10. **Feedback:**
    - A "Report a problem / suggest an improvement" button sits on every screen.
    - It stores the message, the user or badge, the page, device info, and a status (new, seen, fixed).
    - Admins get a simple list.
11. **Negative or odd on-hand:** never blocks anyone. It shows a "Check this count" flag, and work continues.
12. **Two supervisors at once:** every action appends to the ledger, and nothing overwrites. Each screen shows the latest activity, and the data refreshes after every save.
13. **Export:** admins can export CSVs of items, current stock by location, and the full ledger. It's a backup and a trust-builder.
14. **Time:** stored in UTC and shown in America/New_York.

## 5. Screens and build order (each slice is a finished vertical slice)

- **A. Foundation:** schema, RLS, auth, seed data, app shell, role routing, dark mode, feedback button, roster import.
- **B. EMT usage log.**
- **C. Supervisor work:** the walkthrough, the Needs view, and restock/transfer (full and partial). Also the review list for flagged logs and voids.
- **D. Hub:** hub count, receive delivery, last-counted safeguards everywhere, and the expiring-soon list.
- **E. Admin:**
  - management screens for items, PAR, stations and users
  - an admin dashboard: what to order for the hub, most-used items by item, station and region, and the last count, restock and delivery times
  - the feedback list and CSV export
- **F. Director and launch:**
  - a director dashboard with yearly usage totals and analysis
  - demo mode with fake data
  - a one-page quick-start guide plus a QR code for the live URL

**Stretch, later:** an offline queue for the EMT log, expiry alerts, and PAR suggestions from usage trends.

## 6. Design and UX rules

- **Layout:** mobile-first, big touch targets (at least 48 px, with 56 px for the main actions), high contrast.
- **Colours:** dark mode follows the device by default, with a manual toggle and low-glare colours for 12-hour night shifts.
- **Wording:** plain English and EMS terms. Fewer taps beats more features, and every screen makes the next action obvious.
- **Look:** clean and professional, credible enough for a director. The installed `ui-ux-pro-max` and frontend-design skills guide it.

## 7. Engineering rules

- **No secrets anywhere:**
  - no hardcoded access codes
  - no `service_role` key in the repo or the client; only the publishable key in client code
  - no secrets in Git
- **RLS:** no write policy uses `true`. Writes go through role-checked functions or role-checked policies.
- **Automated tests:**
  - an RLS matrix test that tries reads and writes as anon and as each role and prints pass/fail
  - ledger maths tests and PAR tests
- **Old data:** existing Supabase data is never deleted or changed until it has been exported and the owner confirms.
- **Deploys:** Netlify branch previews. Production deploys only after the owner approves.
- **Workflow:** one editing agent at a time, and commit before any handoff to Codex. `AGENTS.md` is the shared source of truth. Codex reviews and double-checks only.
- **After each slice:** run lint, build and tests, commit, and update `PROGRESS.md`.
