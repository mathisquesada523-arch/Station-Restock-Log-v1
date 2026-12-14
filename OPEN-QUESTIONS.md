# Restock v2: Open Questions and Pushback

Each question records the **default I chose** and **why**, so work can continue without waiting. Change any default by writing your answer under it. Items marked **NEEDS YES** can't go ahead without the owner's approval.

---

### OQ-1 Badge numbers aren't a password (pushback)
Badges are sequential (70001–70200) and visible on uniforms. Anyone with the app link can log usage under someone else's badge, or spam fake usage.
- **Default:** keep badge-only for the beta, as you asked. Damage is limited by:
  - per-badge and per-device rate limits
  - outlier flags that land in a supervisor review list
  - a device tag on every entry
  - one-tap voids
- **Why:** it's the fastest flow for gloved hands, and the stock counts correct any drift.
- **Recommend for after the beta:** a 4-digit PIN per EMT, or a QR code posted at each station. It's in the backlog.

### OQ-2 Which station is the main in each region? (UNCONFIRMED)
- **Default:** the lowest number in each region, so 11, 21, 31 and 41 are mains, and the rest are subs under them.
- It's shown as **UNCONFIRMED** on the admin Stations screen, and admins can change it without code.

### OQ-3 Does the hub have a station number? How many ambulances per station? (UNCONFIRMED)
- **Default:** the hub is named "Hub", with no number, no region and 0 ambulances. Every station gets 1 ambulance.
- All of these are flagged UNCONFIRMED. Ambulance counts drive PAR, so please send the real numbers.

### OQ-4 Do FTOs sign in?
"Read-only view of their station's stock" needs a sign-in, because a badge alone can't protect stock numbers.
- **Default:** an FTO with an agency email gets a sign-in like a supervisor. An FTO without one simply uses the EMT flow.
- "Their station" = a **home station** set on their roster row. The access is controlled by the `stock.read_home` permission, which is one row to change.

### OQ-5 Station list mismatch
The live app's station picker also lists **13, 24 and 33**, which aren't in your brief.
- **Default:** seed only the brief's 11 stations (11, 12, 21, 22, 23, 31, 32, 34, 35, 41, 42). Admins can add 13, 24 and 33 in one minute if they're still real.
- **Why:** the brief is newer than the old code.

### OQ-6 What should the hub's PAR be?
- **Default:** the sum of all active stations' PARs, meaning "enough to refill every station once". Admins can override it per item.
- "What to order" = the hub's target + the open station needs − hub on-hand.

### OQ-7 PAR numbers per item
The brief defines the formula but not the numbers (`par_per_ambulance`, `main_station_buffer`).
- **Default:** every item starts at 0 and is flagged "PAR not set". I checked the legacy 140-item list: **none** of its items have a PAR filled in.
- Entered needs still work without PAR. Computed needs (PAR − on-hand) only appear once PAR is set.
- **Please send:** the PAR sheet you use today, if there is one.

### OQ-8 When is "used" for an end-of-shift batch?
If an EMT logs at 07:00 what they used at 22:00, and a supervisor counted at 23:00, that count already reflects the usage. Subtracting it again under-counts.
- **Default:** usage time = submit time. The form has an optional "Used earlier this shift" toggle that sets the time to the start of the shift (07:00 or 19:00). The ledger orders by that time, so a later count isn't double-subtracted.
- **Why:** it's simple, and any drift is fixed at the next count.

### OQ-9 New Supabase project, Netlify branch preview, pushing the branch (NEEDS YES)
1. **Create a new free Supabase project `restock-v2`.** The reasons are in `DATA-MODEL.md` §9. Your org has room: 1 of 2 free active projects is in use.
2. **Push the `rebuild-v2` branch to GitHub.** This does **not** deploy production, which only deploys from `main`.
3. **Turn on Netlify branch deploys** for `rebuild-v2` on the existing site, and add 2 environment variables for branch deploys only:
   - `VITE_SUPABASE_URL`: the v2 project's address.
   - `VITE_SUPABASE_PUBLISHABLE_KEY`: the v2 project's public key. It's meant to be public, and RLS is what protects the data.

   The live site keeps running the legacy app until you approve a production deploy.

### OQ-10 Free-plan pauses and backups (risk)
- **The risk:** free Supabase projects pause after 7 days with no activity. A paused project means a dead app on a holiday week. They also have **no automatic backups**.
- **Recommend:** Supabase **Pro at $25/month** for the beta. It never pauses and has daily backups.
- **If you stay free:**
  - a weekly scheduled "keep-alive" ping (a GitHub Action, free)
  - the admin CSV export run weekly as a backup
- **Default until you decide:** build on free, add the keep-alive in Slice A, and remind you before the beta starts.

### OQ-11 Sign-in emails for supervisors (risk)
- **The problem:**
  - Supabase's built-in email only sends to your own Supabase team addresses, and only a few per hour.
  - Invites to agency emails will fail without a custom email provider (SMTP).
- **Default:** an admin creates each supervisor, admin and director account in the app. A small server function, a Supabase Edge Function, does this using a secret key stored only in Supabase, never in Git.
  - The admin gets a one-time temporary password to hand over in person.
  - The user must set their own password at first sign-in.
- **Later:** a custom SMTP provider (backlog) for self-service password resets.

### OQ-12 New tools to install (NEEDS YES)
These are dev and runtime packages from npm, not plugins:

| Package | Publisher | Why | Can access |
|---|---|---|---|
| `react-router-dom` | Remix / Shopify | Screens and role routing | Nothing outside the app |
| `vitest` | Vitest team (Vite org) | Unit tests | The local project only |
| `@electric-sql/pglite` | ElectricSQL | Real Postgres in Node, to test the SQL and RLS offline | The local project only |
| `papaparse` | open source (mholt) | Parsing the roster CSV | Nothing outside the app |
| `qrcode` (Slice F) | open source (soldair) | The QR code for the quick-start sheet | Nothing outside the app |

I'll drop `framer-motion`, which the new UI won't need. Other UI work is plain CSS, with no Tailwind and no chart library: the bar charts are simple SVG.

### OQ-13 The repo is public
The v2 code will be visible on GitHub. That's safe for code, because security comes from RLS, not secrecy. But:
- **Never committed:** roster CSVs, exports or backups. They're added to `.gitignore`, and the backup folder sits outside the repo.
- **Seed data:** the station numbers and region names *will* be public, since they're seed data. If that's a problem, they can be entered through the admin screen instead.

### OQ-14 The old live app during the beta (pushback)
- **The problem:** the old site's database is still open to anyone (read, edit, delete), and it holds employee IDs.
- **Recommend:** once v2's beta starts and the old data is exported, take the old app offline and pause its Supabase project.
- **Default:** do nothing to the old app or data without your item-by-item OK.

### OQ-15 Which item list is the seed?
There are two legacy lists:
- the **140-item** bulk inventory list (`inventory_items`, 10 categories, with pack sizes)
- the **83-item** crew picker in the old code (12 categories)
- **Default:** the 140-item list is the master. That matches "~140 items" in your brief. Pack sizes become the pack note, for example "case of 10 = 100 each". Crew-picker items with no match are added and marked "from crew list, check".
- **Why:** one list avoids two names for the same thing. Admins can deactivate extras.

(For the record: during Step 0 the old project was briefly unreachable, with error 526 during a Supabase upgrade. It came back on its own, and the export finished read-only.)

### OQ-16 Shared devices remember the last badge
On a shared GETAC, the next person could submit under the previous badge.
- **Default:** remember the badge, but show it big at the top ("Logging as **70044**. Not you?") with one tap to change it.
- **Why:** it keeps the 30-second target and makes a mistake obvious.

### OQ-17 Timeline (honest estimate)
Slices A, B and C "this week" is tight.
- **Realistic:** A and B (foundation plus the EMT log) are usable by mid-week. C (walkthrough, Needs, restock) is the larger slice.
- I'll build them in order and stop at Gate 2 with whatever is finished and verified, rather than ship anything half-done.

### OQ-18 Director "yearly usage"
In v1 the history starts on day one of the beta, so yearly totals will be thin at first. Importing the legacy logs as historic usage is in the backlog.
