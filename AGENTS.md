# Station Restock Log

Read `C:\Users\mathi\Projects\PROJECTS.md` first: master index, ground rules, and the Claude/Codex switch phrases ("going to codex" / "back from codex" in Claude, "going to claude" / "back from claude" in Codex; see its section "Switching between Claude and Codex"). Follow them exactly.

## Next step

**Claude, Dec 15, owner's app notes (7 pieces), LOCAL ONLY, nothing pushed or applied.** Commits on `rebuild-v2`: `0efeec9` sortable headers, `018050d` count wording/refresh/phone fit, `000c876` undo, `637c960` Freehold-only + PAR/email, `07efd5a` storage spots, `483b4ca` maps + item codes. 169 tests pass, lint clean, build OK. Backup of live PAR templates/overrides/items (4 templates: FREEHOLD PAR 144, 1 Truck 95, 2 Truck 89, MAINs 96) in `_recovery/restock/par-backup-2026-12-15/`.
- **Needs owner yes:** apply migrations `20261215000100_v2_undo`, `0200_v2_hub_only`, `0300_v2_roster_email`, `0400_v2_storage_spots`, `0500_v2_maps_aliases` to `restock-v2` (in order, all additive; templates untouched), then push `rebuild-v2`. The front end tolerates the missing columns until then.
- **Still to do (piece 7 rest):** Receive delivery > "Paste invoice lines" that matches item names/codes (aliases) and fills quantities (qty × items per box); photo/receipt scanning (OCR) is a later step that needs an AI/OCR service, so ask the owner first.
- **Owner follow-ups after going live:** remove the leftover example need (XL Nitrile Gloves at Station 12) with Needs > Station drop-offs > Remove request; review the 43 suggested Freehold-only items in Supplies; add station addresses on each station page for directions.
- Findings: "Remove from History" was browser-only (now labelled); location_summary showed reversed restocks (fixed in 0100); the 11 Freehold items without PAR were never in the template (8-18 FR suction, Child BVM, Bulb Syringe, Portable Suction Unit, Suction Unit Charger, Board Splint Kits); the owner's email was locked because their badge sign-in uses the placeholder `badge-70019@restock.invalid`.

**Claude, Dec 14, header tweaks LIVE (owner yes):** migration 1200 applied to `restock-v2` (70019 position = Supervisor; anon still cannot run `my_profile`), `rebuild-v2` pushed at `5c5be10`, test site serves the new bundle, `main` site still 200. **Next:** owner reloads the test site and checks the header. Details: brand now reads only "EMS supply log" (the "Restock" word and divider are gone). The user chip under the name shows the roster position (e.g. "Supervisor") instead of the access role; it falls back to the role label when no position is set. New migration `20261214001200_v2_profile_position.sql` adds `position` to `my_profile()` (read-only function change). Lint clean, build OK, 147 tests pass. **Next:** owner yes to apply 1200 on `restock-v2` and push `rebuild-v2`. Until 1200 is live the chip still says "Admin".

**Claude, Dec 14, design + cleanup PUSHED (owner yes):** `rebuild-v2` pushed with the calmer design, the placeholder cleanup, and (owner request) the fake preview data removed: `src/dev/mockSupabase.js` and the `?mock=` switch are gone, so the local preview now always uses the real test database. The unused `qrcode` package is removed too. 147 tests pass. **Next:** the owner checks the new look on https://restock-v2.netlify.app/.

**Earlier, placeholder cleanup:** removed Codex's dev-only `sample-workspace.html` page and its sample props in Needs/Review, and the fake example values in empty boxes (badge 70###/70001, "e.g." names). Search hints and the PAR default-number hint stay on purpose. Crew flow re-walked on a phone (badge, station, item, submit, all against mock data). 147 tests pass.

**Claude, Dec 14, UI pass 2 (local commit, NOT pushed):** after the owner asked for less colour and a more grown-up look: the header is light with hairline borders and underlined tabs; main actions are near-black (white in dark mode); blue is used only for links and focus; status colour appears only on problem numbers (overdue, discrepancies, unconfirmed); stat tiles are one joined strip; badges are outlined with a small status dot; the hub and main stations use the same dark number square; headings are lighter. Lint clean, build OK, 147 tests pass. Checked on desktop light, phone dark, `?mock=admin` and `?mock=crew`.

**Claude, Dec 14, UI redesign (local commit on `rebuild-v2`, NOT pushed):** new design system in `src/index.css` (navy command bar with nav inside, crisp cards, one blue for actions, status colours, dark mode). Stat tiles (`Stat` in `ui.jsx`) on Stations, Station detail and Needs; Stations is a card grid; Needs regions are cards; crew badge screen has a hero with steps 1-2-3; Activity has type icons; every page header has an eyebrow. Lint clean, build OK, 147 tests pass. (The dev-only `?mock=` preview data was removed later the same day at the owner's request.) **Next:** owner says yes to push `rebuild-v2` (deploys the test site), then the busy-agency stress test (plan: offline PGlite database, no live writes).

**Claude, Dec 14, LIVE (owner yes):** migrations 0800, 0900, 1000 (`badge_pins`), 1100 (create/delete PAR template) applied to `restock-v2`. `rebuild-v2` pushed at `4e7f5eb`. https://restock-v2.netlify.app/ serves it (bundle name differs from a local build; content checked: "Create your own PIN", "Name this template"). Edge Function `pin-login` v2 deployed (verify_jwt false); a live check of a bad new PIN gives 400 with no write. `main` untouched.
- Owner row 70019: position "Supervisor", role admin (admin = every permission), linked sign-in. The owner said do NOT add the directors or anyone else yet. The names list is in the owner's chat only (no badge lists in Git).
- Personal PIN: first badge sign-in uses the shared PIN, then the person creates their own 4-digit PIN. After that only theirs works. 5 wrong tries lock the badge 15 min. Admin → People has "Reset PIN". `badge_pins` was empty at rollout.
- PAR page: New template uses the station-style table (loose number or Use boxes), and the name is asked at save. Edit/Delete templates. At a station: Edit PAR levels, or Use template then Save. Use boxes is on every location; pack notes are hidden under names.
- **Next:** the owner signs in on the live site (shared PIN → create own PIN), then tries New template → Save → Use template on a station. Report anything off. Then: supervisor-and-up badges when the owner sends them.

**Back to Codex (Dec 14):** Claude made no code changes after Codex's `507f9f1`. Codex resumes from the Dec 14 Claude takeover checkpoint in CODEX-HANDOFF.md, which is still accurate. Latest live v2 commit is 9569391. The People editor and separate roster position are local and need migration 0900 approval. Retrieve the owner's roster before entering people.

Codex checkpoint on rebuild-v2: read CODEX-HANDOFF.md. Next, reproduce the double-restock case with two supervisors offline before piloting. The signed-in phone walkthrough is also pending.

**NEXT JOB: LIVE on the test site (Dec 14, 2026, owner yes). Migration 0700 applied to `restock-v2`; `rebuild-v2` pushed (`6a504ca`); the branch deploy serves the same bundle as the local build (`index-_sTn0l-5.js`), `main` untouched (HTTP 200). Next: the owner clicks through Supplies, PAR, Needs and Receive delivery as badge 70019 and reports anything off.**
Live checks after 0700: Station 11 = `Station 11 / Freehold` (hub), Station 12 = West main, 10 categories, 0 items without a category, `public_locations` 10, `public_items` 99, 37 public functions, 27 policies, anon cannot execute the new functions; security advisors show only the known expected items. The old Station 11 row had one empty walkthrough batch (no counts or needs, 06:26 UTC today), so it was kept inactive as "Station 11 (merged into hub)" instead of deleted; it shows nowhere.
What was built (owner's six requests):
1. **Stations:** migration 0700 makes Station 12 the West main and merges Station 11 into the hub (`Station 11 / Freehold`, `type = hub`, `station_number = 11`). Its old row had one empty walkthrough batch, so the migration kept it inactive ("Station 11 (merged into hub)") instead of deleting it. Hub stays out of `public_locations()`; new RLS hides the hub row from FTOs.
2. **Admin → Supplies** (`src/pages/admin/Supplies.jsx`): add/rename/deactivate/remove items, add/rename/delete categories (delete moves items to a chosen category), select items and move them. New `categories` table; `items.category` FK with `ON UPDATE CASCADE`. Functions `admin_save_category`, `admin_delete_category`, `admin_save_item`, `admin_move_items`, `admin_delete_item` (only items never logged). Audited via `config_changes` triggers. The owner's "Oxygen Tools → Oxygen, with Portable tanks and Main tanks" is done in the app, not seeded.
3. **Admin → PAR** (`src/pages/admin/Par.jsx`): pick a station, Edit, type PAR per item (blank = default rule, 0 = not kept here), Save. `admin_set_par` writes `par_overrides`.
4. **Needs** (`src/pages/supervisor/Needs.jsx`): new `station_needs()`: per station item, needed = max(PAR − on hand, open walkthrough request). Region → station → items, region filter chips, "Region total" per region. **Why the owner saw nothing before:** EMT usage at 31 and 34 lowered on-hand, but no PAR was set anywhere and needs only came from walkthroughs. Items used with no count/PAR now show as "check" with a banner telling the admin to set PAR and count.
5. **Hub receiving** (`src/pages/supervisor/Receive.jsx`, route `/stations/:id/receive`, "Receive delivery" button on the hub): cases × boxes per case × each per box, shown before adding and in a review step, saved as `delivery_received` with the maths as each line's note (`receive_delivery` now takes a per-line `note`). Logic in `src/lib/delivery.js`.
6. **Top bar** (`src/lib/nav.js` `navGroups`, `AppShell.jsx`): left = crew ("Log supplies", big, primary; "My station" for FTOs). Right = locked dashed group with a lock icon ("Supervisor · Sign in" when signed out; role label + Stations, Needs, Review, People, Supplies, PAR when signed in). Topbar "Staff" link moved into that group.
Checks: lint clean, build OK, **84 tests pass** (new `tests/db/catalog.test.js` 18 tests, access matrix +7 rows, unit tests for delivery maths, PAR, needs rollup, nav). Local click-through as anon (desktop + 375 px phone): top bar, `/log` load from the live DB, no console errors. **Not checked:** signed-in pages in a browser (needs migration 0700 live and the owner's PIN sign-in).

**v2 rebuild, branch `rebuild-v2`: Gate 1 APPROVED (Dec 14, 2026). Slices A, B and C built. Live database fully migrated and verified. `rebuild-v2` pushed and branch-deployed at https://rebuild-v2--stationrestocklogv1.netlify.app/. Resume at "Next, in order" step 3.**
Owner approved everything at Gate 1: the new Supabase project, the npm packages, pushing `rebuild-v2`, and Netlify branch deploys. Pro vs free was not chosen, so the default is free plus a keep-alive (no money spent).
- **Done:**
  - Supabase project **`restock-v2`**, id `jkyelquzbxkfhxqqwnpy` (free, us-east-1).
  - **All 5 live migrations applied:** `v2_schema`, `v2_functions`, `v2_rls`, `v2_seed_base`, `v2_seed_items`.
  - **Live = local verified** (fingerprint query vs PGlite, all identical): 30 public functions, 140 items (99 active), 12 locations, 20 role permissions, 26 RLS policies, 134 columns.
  - **Security advisors:** only expected items. SECURITY DEFINER functions are callable by design (each checks permissions itself; anon gets only `public_items`, `public_locations`, `submit_usage`, `submit_feedback`). `submission_guard` has RLS and no policies on purpose. Two WARNs worth a small hardening migration later: `default_org` and `stock_events_immutable` have no fixed `search_path`.
  - **Live anon check:** every table returns permission denied; `bootstrap_first_admin` and `stock_levels` are denied; `public_items` returns 99 rows, `public_locations` 11 (no hub).
  - **Edge Function `admin-create-user` deployed** (v1, `verify_jwt = false`). Without a sign-in it returns 401, and a bad token returns 401 too (not 500), so its env, including `SUPABASE_ANON_KEY`, is set.
  - `.env.local` created (v2 URL + publishable key, git-ignored). Dev server checked as anon: home, `/log` badge step, station list (11 stations by region) and item list (active items only, pack notes shown) all load from the live DB, no console errors. **Submit not pressed.**
  - Front end for Slices A, B and C (`src/`), keep-alive workflow, `netlify.toml`, `public/_redirects`, PWA manifest, `.env.example`. Checks: lint clean, build OK, 49 tests passed.
- **Next, in order:**
  1. **Done:** pushed `rebuild-v2` to GitHub (`main` untouched; live site still HTTP 200). Netlify site `stationrestocklogv1` (id `2bb84947-89b0-4851-8653-9ca4a430bb01`) now has `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in the **branch-deploy context only** (production has no env vars; legacy hardcodes its keys). "Builds only" scope is refused on this plan, so the vars use all scopes. Branch deploys set (Dec 14, 2026, via the owner's signed-in Chrome): production branch `main`, additional branch `rebuild-v2` only. Deploy Previews setting left as it was. First branch build (`8a71db5`) finished in 10s; the deployed `/log` loads the live station list as anon (no submit). Production still published from `main@363fe94`.
  - **Tip:** the owner's Chrome (Claude in Chrome) is signed in to Supabase, Netlify and GitHub. Use it for dashboard-only settings (GitHub secrets, Supabase Auth settings).
  2. **Done (Dec 14, 2026):** GitHub repo secrets `RESTOCK_SUPABASE_URL` and `RESTOCK_SUPABASE_PUBLISHABLE_KEY` set via `gh secret set` from `.env.local` (values never printed). The same ping run locally returned HTTP 200. Then, with the owner's yes, pushed `273b18f` to `main`: it adds only `.github/workflows/keep-alive.yml` on top of `363fe94` (no app code). A manual run on `main` passed with HTTP 200, and the live site still answers HTTP 200. The keep-alive now runs Mon and Thu. **Local `main` is out of sync:** it still holds two unpushed notes-only commits (`f4980d3`, `3c175d6`) and lacks `273b18f`. Rebase them onto `origin/main` before the next push to `main`.
  3. **Changed Dec 14, 2026 (owner decision): badge + PIN sign-in for the testing phase instead of email accounts. LIVE on the test site.** Edge Function `pin-login` (v1, `verify_jwt = false`) checks badge 70001 to 70999 and the shared PIN against a SHA-256 hash in the locked table `public.test_login` (migration 0600: RLS on, no policies, no grants). A badge on the roster as supervisor/admin/director keeps that role; any other badge gets a roster row ("Badge 70xxx", FTO). Each badge has its own account `badge-<badge>@restock.invalid`, so actions stay per badge. Roster row added by one-off SQL: 70019 (owner), admin. Live checks: wrong PIN 401, bad badge 400, 70019 gets a session and `my_profile` = admin. FTO path not run live (it would add a roster row). Other supervisors/admins/directors: owner adds their badges on Admin → People when known (until then they sign in as FTO). The PIN value is never written in Git. **Before real use:** delete `pin-login`, drop `test_login`, go back to individual email sign-ins. Then the signed-in half of the live RLS check (TEST-PLAN section 2 live) and signed-in click-through (FTO, supervisor, admin).
  4. Update `PROGRESS.md`, then stop at Gate 2 with the report.
- **Owner bootstrap, later:** create your own login in Supabase Authentication, then run `select public.bootstrap_first_admin('<your email>', '<your name>');` in the SQL editor. Turn off public sign-ups.

**Legacy app (on `main`, tag `legacy-v1`):** still live, untouched.

## Completed fixes

- Dec 15, 2026: owner's app notes, local commits (not live): click-to-sort table headers and Sort-by chips; badge on one line; "walkthrough" → "count"; Refresh shows spinner + "Updated <time>"; tables fit a phone; undo (reversed restocks/undone counts leave Last restocked/counted, Remove request, Activity > Counts > Undo count); Freehold-only items; PAR template editor lists every item; No PAR filter; badge sign-in emails editable; Freehold storage spots with By category / By storage spot count; Apple/Google Maps directions; item other names/codes.
- Dec 14, 2026: Codex added box counts, PAR-based restock suggestions, and crew cart review. Lint, build, and 136 offline tests passed. See CODEX-HANDOFF.md.

- Dec 14, 2026: built the owner's six requests on `rebuild-v2` (Station 11 = hub, Admin Supplies + categories table, Admin PAR, Needs by region, hub receive-delivery maths, crew/supervisor top bar). Migration 0700 written and tested offline, then (owner yes) applied live and `rebuild-v2` pushed.
- Dec 14, 2026: testing-phase badge + PIN sign-in built and put live on the v2 test site (owner yes): migration 0600 `test_login`, Edge Function `pin-login`, owner badge 70019 as admin, `rebuild-v2` pushed.
- Dec 14, 2026: added the keep-alive GitHub repo secrets (v2 URL and publishable key). Then pushed `keep-alive.yml` alone to `main` (`273b18f`, owner yes); a manual run passed.
- Dec 14, 2026: pushed `rebuild-v2` (owner yes) and set the two v2 env vars on Netlify, branch-deploy context only. Then turned on the Netlify branch deploy for `rebuild-v2` only (production stays `main`).
- Dec 14, 2026: v2 live DB finished. Applied seeds 0400 and 0500, verified live = local by fingerprint, ran security advisors, deployed `admin-create-user`, checked anon access live, and clicked through the EMT log as anon against the live DB (no submit). Nothing pushed.
- Dec 14, 2026: v2 Slices A, B and C front end built (one commit), lint/build/49 tests green. Live migrations 0100 to 0300 applied to `restock-v2`; seeds 0400 and 0500 still to apply. Legacy `src/App.jsx` UI removed from this branch.
- Dec 14, 2026: v2 Gate 1 approved.
  - Created the Supabase project `restock-v2` and installed the packages.
  - Wrote the v2 migrations (ledger, PAR, validated write functions, RLS, and seed data: 140 items, 41 of them durable and inactive).
  - Offline tests are green: 28 ledger, PAR and EMT tests, plus the 180-cell access matrix.
- Dec 14, 2026: v2 rebuild, Steps 0 to 2.
  - Exported all legacy tables read-only to `_recovery/restock/legacy-backup-2026-12-14/`: 140 items, 17 logs, 140 + 28 count rows.
  - Tagged `legacy-v1` and created the branch `rebuild-v2` (both local).
  - Wrote the Gate 1 plan docs. Nothing is built or pushed, and no live data was changed.
- Nov 18, 2026: Recovered the source from GitHub `main` (`7a7fe1e`), added the launcher, notes and ignore rules, and passed the build and offline browser checks.
- Nov 18, 2026: Set up the Claude Code + Codex team workflow notes.
- Nov 18, 2026: Fixed two Codex review findings. `start.bat` now reinstalls when an earlier install was interrupted, and the setup notes add `/reload-plugins` before `/codex:setup`.
- Nov 18, 2026: Owner lifted the commit pause. Local commits resume. The supervisor code stays unchanged until the security fix (see below).
- Nov 18, 2026: Built the security fix locally. Approved plan, not yet live.
  - Supervisor Login now uses Supabase Auth email and password instead of the hardcoded code, which is removed from the source and bundle. The session is kept in memory only, so a reload signs the supervisor out on shared devices. The crew view reads no data, and supervisor data loads only after sign-in. An account that isn't on the supervisor list is signed out.
  - New migration `supabase/migrations/20261118120000_supervisor_auth_rls.sql`: adds a `public.supervisors` allowlist and `is_supervisor()`, and drops all the "allow anyone" policies. Crew can only add supply logs, with checked values and columns. Only listed supervisors can read or change logs and the inventory tables.
  - The offline fixture now mocks the Supabase sign-in. It checks that the crew view makes no reads, a wrong password is rejected, a supervisor sign-in loads the data, and signing out returns to the crew view. It passed, and the build passed.
  - Not covered offline: the database rules themselves. Check them on the live project after the migration is applied.
- Nov 18, 2026: With the owner's yes, pushed `4d5f730` to `main`. Netlify then served the email and password sign-in (**later reverted the same day, see the next entry: the live site uses the old code gate again**). A read-only check right after found 0 users in Supabase Auth, so no one could open the supervisor view.
- Nov 18, 2026: The owner chose to restore the old supervisor code for now and pause the security fix. `src/App.jsx` and `src/supabase.js` match `c35b645` again, and the original offline fixture is restored. The build and offline test passed, and the change was pushed with the owner's yes. The Supabase Auth version stays in `4d5f730`, and the migration file stays in the repo, not applied.

The crew view records supplies taken from a station. The supervisor view shows restock logs and manages bulk inventory, including below-PAR stock. PAR is the target stock level.

- Working folder `C:\Users\mathi\Projects\restock-app`.
- Double-click `start.bat` or run `npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort`. Open [the local app](http://127.0.0.1:5173/). For a fresh install run `npm.cmd ci`. Use `npm.cmd run build` to check the production build.
- Recovery baseline `7a7fe1e`. The built JavaScript and CSS matched the Netlify deploy byte for byte. Keep the Windows launcher, the loopback binding, and the ignore rules for `.env` files, dependencies, and build output. Setup left the app code and dependency versions as recovered.
- The crew form passed browser checks. The approved offline browser test confirmed one crew submission in the supervisor dashboard and usage history, plus the below-PAR calculation and reorder filter. Supabase confirmed restoration completed, and the local app received HTTP 200 for all four live startup reads. The live supervisor view still needs the owner's app sign-in. Build passed. ESLint reports eight pre-existing errors. [Supabase project dashboard](https://supabase.com/dashboard/project/tbybflqfgixarvkxhndk) · [Live read-only test log](C:/Users/mathi/Projects/_recovery/restock/browser-live-read-only.log)
- Supervisor code (Nov 18, 2026): the owner chose to keep the old hardcoded code in `src/App.jsx` until the security fix resumes. The value is public in the Git history and the deployed JavaScript, and the database is open to anyone with the public key. Once the migration is live, the old code unlocks nothing. Scrubbing the history isn't needed unless the same value is used somewhere else. Making the repository private is optional and the owner's call. Never write the value into notes, logs, captures, or messages.

## Checks to preserve

- [x] Crew view opens and shows the date, station, category, item, and Submit controls. Choosing a category populates item choices. Leave Submit untouched during production-backed checks.
- [x] The crew view shows the Supervisor Login control.
- [x] With the restored code, the original offline fixture passes (Nov 18, 2026).
- [ ] After rollout, the owner signs in on the live site. Inspect Restock Dashboard, history, and bulk inventory using read-only checks.
- [ ] After the migration, confirm that a signed-out request gets no rows from any table, and that the crew form can still submit.
- [x] Supabase Auth version only (`4d5f730`, fixture `browser-offline-fixture-supabase-auth.mjs`): the crew view makes no reads, a wrong password is rejected, a supervisor sign-in loads the data, and signing out returns to the crew view.
- [x] The initial log, item, count, and movement requests succeeded against the restored backend using read-only access.
- [x] In the approved offline browser fixture, submit one sample crew entry and confirm it reaches the supervisor dashboard and Usage History. In Freehold Inventory, confirm current stock 6 against PAR 10 shows 4 needed and the reorder-only filter excludes an item at PAR.
- [x] A production build completes using the locked dependencies.

## Editing and handoff

Make targeted edits in this checkout. Keep each change limited to the request. Use one editing agent at a time. Recheck the affected workflows after every change and report checks you could not run. Commit each verified fix locally when safe. Keep secrets out of Git and outputs. **Pushing to `main` on GitHub deploys straight to the live Netlify site** (auto-publish is on). Ask before pushing, deploying, or making any live database write, account, schema, or settings change. The owner signs in to live services personally. Use the approved offline fixture described in the README for submission tests. Ask before creating another isolated test setup.

## Team workflow: Claude Code leads, Codex helps

- **Claude Code is the boss.** It plans and builds in this folder.
- **Codex is the employee**, called from inside Claude Code through OpenAI's official Codex plugin (`openai/codex-plugin-cc`):
  - `/codex:review`: read-only second opinion on uncommitted changes. For work that's already committed (the normal case after a handoff commit), use `/codex:review --base <commit-before-the-work>`. Without `--base` it sees nothing to review.
  - `/codex:rescue`: delegate a task (for example a stuck bug) to Codex.
- One-time setup per PC: install the [official Codex plugin](https://github.com/openai/codex-plugin-cc#install) (`claude plugin marketplace add openai/codex-plugin-cc`, then `claude plugin install codex@openai-codex`). If Claude Code was already open, run `/reload-plugins`, then run `/codex:setup`.
- **One folder, one editor at a time.** Never make a separate copy of this project for either tool. While Codex works on a delegated task, Claude doesn't edit, and the reverse.
- **Commit before every handoff**, so each side starts from a known commit.
- **Commit tags:** every commit message starts with `[Claude]` or `[Codex]`, followed by a plain-English summary of what changed and why.
- Commits use the owner's Git identity (Mathis Quesada, GitHub noreply email).
- Codex only sees the files and the Git history. Keep this file's **Next step** and **Completed fixes** current and write clear commit messages.
- At the end of a task, or before `/clear`: update **Next step** and **Completed fixes** here, commit, and tell the owner it's safe to clear.

**Restock note:** the earlier commit pause was lifted on Nov 18, 2026. Commit locally as usual. Pushing still needs the owner's yes because it deploys the live site.
