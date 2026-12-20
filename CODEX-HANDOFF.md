# >>> CODEX: START HERE (Claude -> Codex handoff, Dec 20, 2026, owner "going to codex") <<<

Claude's usage ran out (94%). The owner asked for a full handoff so Codex can carry on alone. Read this whole section, then `AGENTS.md` "Next step" (newest entries on top: those are the detailed record of every change), then `docs/testcopy.md`. Older sections below this one (Dec 14) are history only.

## 1. Where things stand right now

- Branch `rebuild-v2`. Local HEAD `d1e4866` + this notes commit. **GitHub/live is at `26a3a59` (app code `cf0ce33`)**. 14 local commits are waiting for ONE push (owner rule: batch pushes, push only when the owner says "push").
- Live DB `restock-v2` (Supabase id `jkyelquzbxkfhxqqwnpy`) has every migration **through `20261220000700`**. Migration **`20261220000800_v2_fto_report_tanks.sql` is NOT live** (applied to the local test copy only).
- Test site: https://restock-v2.netlify.app/ (branch deploy of `rebuild-v2`). `main` = legacy app (tag `legacy-v1`), never touch; a push to `main` deploys production.
- Nothing is half-done. Working tree clean except the untracked `.claude/` folder (leave it).
- Checks at `d1e4866`: 303 tests pass (`npm.cmd test`), lint clean, build OK.

## 2. The very next step (only when the owner says push)

1. Snapshot live first (read-only SQL): counts of batches, stock_events (+ max id), par_overrides, par_templates, app_users, items, fto_reports, eom tables, plus md5 of the on-hand rows (`_stock_rows(null)`) and PAR rows. Last known: batches 62 / events 1158 (max 1338) / PAR 1119 / templates 4 / people 21 / items 175 / fto 0, on-hand md5 `7c99fcb2d8c4f5d53dfc14d5e1639639` (may have changed if the owner counted since; just compare before vs after).
2. Apply `supabase/migrations/20261220000800_v2_fto_report_tanks.sql` to `restock-v2` (functions only: Station report lists items kept OR with stock at the station; tanks Full + Empty; `set_empty_tanks` on accept). Re-run the snapshot: must be identical. Check anon cannot run new/changed functions.
3. `git push origin rebuild-v2`. Check the test site serves the new bundle and `main` site still answers 200.
4. Then write the result in AGENTS.md Next step + Completed fixes, commit with `[Codex]`.

Order matters: apply 0800 BEFORE pushing, or the Station report keeps the old list and the Empty tank boxes do not show.

## 3. What the 14 waiting local commits contain

- `01573f0` Log supplies: bottom bar one row (List (N) beside Submit, hidden until an item is picked); "Used earlier this shift" removed (DB param kept).
- `2486987` EMTs/FTOs see only "Counted in ..." under item names; staff keep box/pack notes.
- `9a2f13a`, `969d050` Open category in every category list is boxed (border, shaded heading, shadow).
- `c2ee433`, `ff94876` Which station?: mains first per region, Home tag, no Keep button, no "Step 2 of 3" when signed in, bigger tiles on computers.
- `2d620c2` Item-list pages max 860px on computers (CSS `:has`), 7 long page descriptions shortened, Station report top tidier.
- `ce15a91` Local TEST COPY (see section 4).
- `6f7dbf6` Restock groups PAR lines by category (bug: `restockNeeds` in `src/lib/walkthrough.js` dropped `category`/`pack_note`); new `formatAgo` in `src/lib/time.js` (no more "just now ago").
- `8902cb6` Supervisor FTO reports (Waiting) show Sent / Now / PAR per line and flag far-off numbers "check" (`src/lib/ftoReport.js` `looksOff`); stock fetched per waiting station (`stock_levels(null)` is cut at 1000 rows); a read note shows "Read"/"Read by".
- `d1e4866` Findings c-h fixed: (c) Activity groups 4+ lines saved together into one row ("Restock: 103 lines · 2,371 units", opens to the lines with Reverse; admin Delete for good on the row), loads up to 500 lines, sorting/History show lines flat (`src/lib/activity.js` `groupEntries`); (d) crew receipt counts units like the Submit button; (e) EOM "Needs a supervisor" hint no longer says only meds; (f)+(h) migration 0800 (see above); (g) "Updated" times show seconds app-wide.
- Plus notes commits.

## 4. Local TEST COPY (use it for any test that writes numbers)

- Owner rule: number tests go on the local copy, NEVER on live. Port **5175** = test copy (orange TEST COPY banner). Port 5173/5174 dev server = LIVE database, read-only clicking only.
- Needs Docker Desktop running. `npx.cmd supabase start` (local Supabase, all migrations), `npm.cmd run dev:test` (app on 5175), `npm.cmd run testcopy:reset` (reload the live snapshot, wipes test rows). Full how-to and local test PINs: `docs/testcopy.md`.
- The test copy currently holds test rows from Claude's FTO + Supervisor run (7 Station reports, crew logs, 2 EOM checks, a Station 12 restock, a Station 31 tank report 3 full / 2 empty). Reset when you want it clean.
- Test badges: 70019 = owner (admin), 70999 = Test FTO (home Station 31), 70998 = Test Supervisor. Never write PINs in Git, notes or output.

## 5. What the owner is doing and how they want work done

- **Page-by-page review, one role at a time:** EMT (done), FTO (mostly done), then **Supervisor**, Director, Admin. A fix asked on one page = the same fix everywhere in the app, at each role's own permission level. Say which other places changed.
- **Never change the owner's numbers on live:** real counts, restocks, deliveries, crew logs, PAR values/templates, People, items, stations, storage spots. No edits, reversals or deletes of real rows. Only rows you created in a test may be removed (one transaction with `set_config('restock.admin_delete','on',true)`). Migrations must leave data unchanged: snapshot counts + md5 before and after.
- **Ask before:** any push, any live DB write or migration, any account/settings change. Owner says the words ("push", "Apply and push").
- **Batch pushes:** keep fixes local, push all together when the owner says ready.
- **Pages must not be super long:** use the shared `CategoryList`/`CategorySection` in `src/components/ui.jsx` (one category open at a time) for long item lists.
- Plain, short English in the app and in notes. No jargon to the owner.
- Browser pane cancels `confirm()`/`prompt()`: run `window.confirm=()=>true; window.prompt=(m,d)=>d||'Test entry'` on the page before clicking a confirm button.
- Windows: use `npm.cmd`/`npx.cmd`. The Vite watcher sometimes misses a file change; restart the dev server if a page shows old text.
- Commits: start with `[Codex]`, owner's Git identity. Record every change in AGENTS.md "Next step" (newest on top) and a one-liner in "Completed fixes", so Claude can resume with "back from codex".

## 6. Everything built in the v2 rebuild (summary; details in AGENTS.md)

- **Stack:** React + Vite front end (`src/`), Supabase Postgres with RLS, all writes through SECURITY DEFINER functions that check permissions (`role_permissions`, see `RLS-MATRIX.md`). Offline DB tests run on PGlite (`tests/db/`), unit tests in `tests/unit/`.
- **Sign-in (testing phase):** badge + shared PIN via Edge Function `pin-login`; first sign-in makes the person create their own 4-digit PIN (`badge_pins`); 5 wrong tries lock 15 min; admin "Reset PIN" on People. Before real use: retire `pin-login`/`test_login` and move to real sign-ins.
- **Roles:** EMT (no sign-in, badge only: Log supplies + EOM start), FTO (`report.submit`: My station, Station report, crew log, EOM start), Supervisor (`walkthrough.write`: Stations, Needs, FTO reports, Activity, Count, Restock, Add, Oxygen), Director, Admin (People, Supplies, PAR, Delete for good, EOM print/delete).
- **Stations:** regions with a main station each (Station 42 main of its region, 41 sub; Station 12 West main); Station 11 merged into the Freehold hub (`Station 11 / Freehold`); Station 32 = oxygen supply.
- **Crew log** (`/log`): badge > station > items by category (one open at a time, green selected counts) > review > submit; tank bottle numbers optional; rate-limited.
- **Counts** (station page Count / Edit / Continue count / Jot down needs / Back up to PAR): Edit prefills today's on-hand; device draft save point; Set aside extra; tanks Full + Empty boxes; count notes shown in Activity > Counts.
- **PAR:** templates (FREEHOLD PAR, 1 Truck, 2 Truck, MAINs) linked to stations (`locations.par_template_id`); editing a template updates its stations; per-station overrides; "Counted in" unit per item (roll/box).
- **Needs:** per region > Freehold load list > station drop-offs; "Temporarily: Inventory Needs" switch (written-down needs only, per device); empty tanks to pick up.
- **Restock / Receive delivery** (hub, cases x boxes x each, invoice paste), **Add** (from Set aside / Freehold / Other), **Activity** (Reverse, Reverse all, Undo count, admin Delete for good, now grouped).
- **Oxygen:** D/M tanks, empties tracked automatically when crews log a full tank used, Oxygen swap screen, bottles tracked by number (D0001-D0326, M001-M053), Oxygen tab with Move / Mark / Vendor swap.
- **FTO reports:** FTO sends on-hand counts + note for any station; supervisor sees full vs partial, Sent/Now/PAR, Accept and save / Dismiss / Mark read.
- **EOM (end of month checks):** vehicles SO-50..87, 90, 91; Unitized items kits (MS numbers); crew flow vehicle > kit > Key dates (once a month, vehicle only, Missing button) > pick pieces (shows what is done this month) > All good / Found something per section; staff board with Expiring, Supervisor items, Reviewed, Roster, admin Print.
- **Design:** calm light header, near-black main buttons, blue only for links/focus, dark mode, phone-first (checked at 375px).

## 7. Open items / ideas not built (ask the owner before starting any)

- Owner's next review: **Supervisor pages** (after the push). Then Director, Admin.
- After the review: extensive live test as 70019 / 70999 / 70998 with snapshot + full cleanup (method in AGENTS.md, Dec 20 live click-through entry).
- Open owner questions: done EOM pieces stay visible or hidden; Unitized items has no set shift; pry bar listed under Equipment.
- Not built: set aside inside an FTO Station report; reminder for old set-aside lines; admin edit of a saved EOM check; reversing an oxygen move fixes tank counts only, not bottle places; photo/OCR invoice scanning (needs owner OK for an outside service).
- Before production: real individual sign-ins, retire the old open legacy app, Supabase backups, own domain, 2FA on all accounts (roadmap doc in memory).

---

# Restock v2 handoff — December 14, 2026

Claude stopped on `rebuild-v2` after testing and writing up the findings. In the last Git check, local HEAD was `01a95de` and GitHub was at `6a504ca`. The two local commits were notes-only.

Claude reported 41 passing offline busy-agency scenarios and 14 findings. It used placeholder data and reported no live database writes. Claude checked the crew logging screen at phone size without submitting. Signed-in Counts, PAR, and Needs still need a browser check.

Claude's uncommitted files are `SCENARIO-REPORT.md` and `tests/db/scenarios.test.js`. Preserve both. The findings are still open.

Next step: Read `SCENARIO-REPORT.md` and confirm which fix to tackle first: consistent units and box counting, or populating Restock from Needs.

Use one editing agent at a time. A push to `main` deploys the live Netlify site and requires owner approval. Keep credentials out of notes and output.

## Bookmark: Codex takes over while Claude is paused

Start here when returning from Claude's usage interruption. The owner authorized Codex to continue improving `rebuild-v2`, run the offline busy-agency checks, and update this handoff as work is verified. Preserve Claude's scenario report and tests.

### Codex checkpoint

- Added a box calculator to station walkthroughs and hub counts. It fills in the existing on-hand field and never infers units from a pack note. Existing quantities keep their meaning.
- Restock includes PAR shortages after subtracting open walkthrough requests for the same item. It keeps the original request links and refreshes data on a new restock.
- Crew can review and adjust the selected items before submitting even when filters hide them. The badge input now uses instructional placeholder text.
- Preserved Claude's scenario report and test suite. Cleaned up two lint findings and added an assertion to the existing PAR scenario.
- Verified locally: lint, production build, 136 tests including all 41 busy-agency scenarios. Signed-in browser checks still pending. No push, deployment, or live Supabase action in this pass.
- Next: reproduce and address the duplicate-restock case with two supervisors offline. Also open: catalog-wide counting units, backdated usage around a count, signed-in phone checks, and production sign-in readiness.

### Owner correction and product direction

Box counting is for the Freehold hub only. Station walkthroughs keep direct counts. Verified lint, build, and all 136 offline tests after the change.

Suggested workflow to discuss with the owner: truck readiness and quick usage, supervisor exception triage, Freehold pick and pack, station receipt, then a vendor reorder draft for what Freehold cannot cover. Keep the NJ BLS minimum, agency PAR, and vendor case sizes separate.

### Owner clarification: regional supply workflow

- Restock tracks supplies at stations: usage, stock, restock, and reordering. Truck checklists and monthly expiration checks are separate agency workflows. Patient information is outside scope.
- Supervisors cover assigned primary regions and can cover a secondary region when its usual supervisor is unavailable. Exact assignment and handoff rules are still open.
- Show the total load for a region, then break down the same load by station so a supervisor can see what goes to each stop. Freehold is the hub and the only place with sealed-box counting.
- Vendor reorder details are still open. Freehold shortages could produce a reviewable list once the agency confirms its ordering process. Expiration tracking is not a current priority.
- The existing Needs view already has region totals and station details. Build on it when designing the regional pick list and tracking partial fills.

### Supervisor UI pass

- Display the existing hub name as Freehold. The database name and ID are unchanged.
- Freehold PAR can be entered directly or calculated from sealed boxes, units per box, and loose units. Other locations use direct entry. Switching locations cannot reuse a prior location's loaded overrides for editing.
- Restock Needs uses actionable language, expandable stock discrepancy explanations, and a region load list with quantities by station. Supply Activity opens on all recent entries with an on-page item/station/badge filter.
- View the read-only sample at http://localhost:5173/sample-workspace.html with the dev server running. It disables the database client and uses example rows. HTTP 200 verified; automated browser rendering was blocked by the host.
- Verified production build, lint, and 136 tests. Still to do: review the sample and signed-in UI visually, then tackle multi-supervisor restock coordination.

### Region-first restocking and named PAR templates

- Needs opens on Regions 1–4. Within a region, Freehold load list totals each item and Station drop-offs splits quantities by station. Count discrepancies are separate and collapsed. A drop-off launched here defaults to Freehold as the source.
- Review is labeled Activity. It shows transactions already recorded. The regional load list is a live view of outstanding needs; it does not reserve stock or save a picked load.
- Migration 0800 adds shared admin-only named PAR snapshots. Save a configured station as a template, then preview it on another station and save. Template application copies only listed active items, preserves explicit zero, and leaves other items alone.
- Build, lint, and 137 offline tests passed. Migration 0800 is local only. The PAR template panel will show unavailable on the connected test database until the owner approves applying it. Sample workspace uses offline example rows.

### Saved PAR template management

The top of PAR now lists shared saved templates before a stock location is selected. Admins can edit a template's name and item targets in place. Select a destination in Stock location, preview, then save to copy targets there. Editing a template does not change previously assigned targets. The connected preview requires local migration 0800 to be applied with owner approval. Lint, build, and 137 offline tests passed, including admin-only edit and assignment.

### Freehold sealed packaging

The Freehold count and PAR calculator now use sealed boxes × units per box × individual items per unit, plus loose individual items. Items per unit defaults to 1 for boxes that contain individual items directly. Build, lint, and 138 offline tests passed.

### Freehold upstairs/downstairs counting

The shared box modal now has Boxes, Units per box, and Items per unit only. Freehold counts have a separate Add/Edit loose items action that keeps the boxed subtotal. The draft is saved on the browser/device under the signed-in account and location, and is removed after successful stock submission or Discard draft. The PAR modal sets the boxed subtotal as a target, which can then be adjusted in its direct total field. Build, lint, and 138 offline tests passed. Verify draft resume in a signed-in browser before pilot.

### Supervisor screen clarity

Needs labels negative ledger totals as below-zero stock balances and shows the affected item and recorded amount. Freehold PAR shows the numeric sum of all active station targets, respecting station overrides including zero. Freehold's own override stays separate. Needs and PAR use more restrained headers, tables, and empty states. Build, lint, and 139 tests passed. Visual pass still pending.

### App-wide visual refresh

Restock now uses a dark slate header, restrained teal actions, grouped activity rows, consistent control surfaces, and wrapping staff navigation. Crew logging remains the primary entry point. Visually checked the local home and crew entry at 375 px, regional load and station drop-offs in the read-only sample, and sample Activity at 1280 px. Lint, build, and all 139 offline tests passed. Signed-in mobile navigation and PAR still need a walkthrough with the owner's session.

### Sign-in navigation

Home and the staff tab strip no longer duplicate the sign-in link or show role labels. The right side of the top bar has a single Sign in action, with Sign out for active sessions. Staff navigation still uses the existing permissions. Build, lint, and 139 offline tests passed during the change.

### App entry

The root now opens the crew log for signed-out users, My station for FTOs, and Needs for supervisors/admins with stock and workflow access. The redundant home action card is removed. Build, lint, and 140 offline tests passed.

### Badge-first cover

The signed-out start page now contains the crew badge field (70###) and Continue, with a single staff Sign in action at the top right. Badge entry starts a station selection without an authentication step. Done resets the cover for the next crew member. Signed-in staff still land in their workspace. Lint, build, and 140 offline tests passed.

### Freehold receiving catalog

Receive delivery now shows expandable categories even with an empty search. Each item has separate Loose and Boxes actions. Box entry uses Boxes × Units per box × Items per unit. Both entry types can be added for the same item and reviewed before saving. Build, lint, and all 140 offline tests passed. Signed-in browser preview still to verify.

### Activity corrections

Activity now says Reverse. Accidental entry is the default reason, common alternatives are selectable, and only Other needs typing. One confirmation still calls the existing audited reversal. Build, lint, and all 140 offline tests passed.

### Activity history and cleanup

Reversed entries automatically appear in History. Supervisors can select and hide other entries from their regular view and restore them from History. Manual hiding is a per-account browser preference and never changes inventory or shared history. Lists start at 25 rows with Show more and retain the existing 14-day / 200-entry query limits. Build, lint, and 140 offline tests passed.

History now has compact expandable rows, Remove from History, Clear visible history, and Show removed for restoration. Removal is a browser preference and leaves the ledger intact. Build, lint, and 140 offline tests passed.

### Separate Netlify project prep

Netlify Forms is wired locally behind the production build variable VITE_FEEDBACK_BACKEND=netlify. It submits only category, message, and page. Local development retains the Supabase feedback route. On the new project, enable form detection before deployment and add the recipient under Forms > Submission notifications. Confirm the new project's audience and database before publishing. The current shared PIN is test-only and migration 0800 remains unapplied. Lint, 140 offline tests, and a Netlify-mode build passed. No project or deploy was created in this pass.

### Netlify deployment

Owner approved publishing the separate Restock v2 site on Dec 14. Pushed rebuild-v2 through 7989171 and created the restock-v2 Netlify project at https://restock-v2.netlify.app/. Its production branch is rebuild-v2 and future authorized pushes deploy to this same URL. It uses the existing restock-v2 Supabase project. Netlify form detection was enabled and a rebuild registered restock-feedback. Alert inbox has yet to be specified. The existing main production site was left alone. Supabase migration 0800 and replacing test PIN auth remain pending. The owner plans to provide supervisor badge numbers first and FTO badges later.

Needs refreshes when the browser regains focus or becomes visible. Count and Restock receipts can take the supervisor back to the same regional Needs view for a fresh stock read. Offline regression confirms both reversing an accidental usage and restocking to zero clear the below-zero warning. Hiding an Activity entry leaves the ledger balance intact. Build, lint, and 141 tests passed. Station 31 live records were not changed or inspected.

## Claude takeover checkpoint — Dec 14

Start here and read AGENTS.md. Work in C:\Users\mathi\Projects\restock-app on rebuild-v2. Use one editor at a time. The permanent v2 site is https://restock-v2.netlify.app/ and deploys from rebuild-v2. Latest verified live commit is 9569391. Owner wants explicit approval before each future push/deploy. main serves the older site. Database changes require separate approval and must target restock-v2. Do not put badge lists or credentials in Git, chat handoffs, or deploy logs.

### Latest local task: People

- Added migration 0900 and the People editor. The roster Position is separate from App access. Add or edit name, badge for an unlinked person, position, access role, and email. Existing account links are preserved. Changing a linked badge/email is blocked until an identity migration can be done safely. The editor is admin-only. It does not support custom per-permission overrides.
- Owner wants their displayed roster position to be Supervisor with the existing admin access retained. This is a position edit after 0900 is approved and applied. Preserve the underlying role and linked account. People hides the raw role in the roster when a position is specified, but admin access is visible to admins in the editor.
- The owner referenced a previously supplied roster of names and positions. Codex did not locate it in the repo or in this chat. Retrieve it from Claude's prior conversation or ask for the source. Do not guess names, roles, or badge numbers. The owner plans to provide supervisor-and-up badges first, then FTO badges later. The current editor requires a real badge to save a person. If needed for name-only staging, design a separate pending roster so drafts cannot sign in or log stock.
- Migrations 0800 (named PAR templates) and 0900 (People editor) are local and unapplied. Do a signed-in read-only browser check after approval and rollout. Lint, build, and 142 offline tests passed, including admin-only edit, linked self-role protection, title/access separation, and badge editing for an unlinked person.

### Recent live work and guardrails

- v2 has a badge-first crew cover and separate staff sign-in, regional Freehold pick lists and station drop-offs, Hub-only box counting with resumable loose-count drafts, and receiving by category. The app tracks station supplies only. Truck checklists, patient records, and expiration-check workflow are separate.
- Activity supports compact History, per-browser hiding and removing, and reversing directly from History. Hiding changes the view only. Reverse corrects stock. Needs refreshes when revisited and shows real remaining negative balances. The user confirmed that reversing the prior test entries worked.
- Feedback is registered as restock-feedback on the new Netlify project. Dashboard email recipient is still open. Latest feedback asks for details and device type.
- Shared PIN remains temporary. Agree on individual staff sign-ins before broad agency rollout. Other open items include regional assignment/backup coverage, reserving a load to prevent duplicate fills, and reorder workflow. Signed-in phone checks remain useful.
