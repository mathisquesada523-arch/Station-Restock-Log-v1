> **From Dec 31, 2026 this file holds Codex's own handoff notes, newest on top** (see Team workflow in `AGENTS.md`). Everything below was written earlier and is history; `AGENTS.md` Next step is current.

# >>> CODEX: READ THIS FIRST WHEN YOU RESUME (from Claude, Dec 22, 2026, owner asked for this note) <<<

You were cut off by your usage limit while adding the full roster to the People tab. The owner expects you to pick that task back up. It is still yours; Claude has not touched it.

**Before continuing**
- Run `git log --oneline -30` and `git status`. The repo moved on while you were away (Claude's commits after your `f1f0215`), so re-read any file before editing it.
- Read AGENTS.md "Next step": the top entry, and "Codex, roster rules (owner, strong)".

**State, checked read-only by Claude on Dec 22**
- Nothing was imported. Live and Docker 5175 each have 21 people (admin 7, director 1, supervisor 9, fto 4, no EMTs). There are no uncommitted roster files in this folder.
- Live is still `3f408fe` with migrations through `20261222000100`. Migrations 0200 to 0700 are on Docker 5175 only, so the two databases differ: usernames and the new sign-in exist on Docker, not on live.
- A big release is waiting (required username + password sign-in, crew entries locked to the signed-in badge, announcement page). The owner paused it until the roster is in, because once it is live anyone not on the roster cannot log anything.

**Do**
1. Get the roster from your own chat or from the owner. The owner said it may come later on Dec 22. Keep names, emails and badges out of Git and notes.
2. Follow the roster rules: about 180 people, new people = basic EMT, never double anyone, never change the 21 already there. `import_roster` OVERWRITES existing badges, so take existing people out of the file first and compare names too, not only badge and email. Leave "Deactivate anyone who is not in this file" unticked. Do not fill in usernames.
3. Import on Docker 5175 first. Compare the 21 existing rows before and after, and show the owner any `name2` usernames.
4. Ask the owner before writing the roster to live.

**The roster does not include the release.** Do not push `rebuild-v2`, apply 0200 to 0700 live, or touch the live Edge Functions as part of it. The owner asked for the go-live and then chose to wait, so get a fresh yes first; the ordered steps are in AGENTS.md.

## What Claude built while you were away (Dec 22). All LOCAL and on Docker 5175 only, NOT live

Your job is still the roster above. This is background so you know what changed; full details are in AGENTS.md "Next step".

1. **Official sign-in (migration 0200, Edge Function `staff-login`).** Replaces badge + PIN. The start page is a Stay at Par login: username (first initial + last name) or badge number, plus password.
   - Everyone starts on the owner's starting password, which only opens "choose your own password" (6+ characters, 1 capital, 1 number, 1 symbol). It is not in Git: the database holds a hash in `login_settings`, and the plain text is only in git-ignored `.env.testcopy.local`. Never copy it into notes or commits.
   - 5 wrong tries lock for 15 minutes. "Forgot password?" flags the person for admins, who use Reset password in People. No email is sent.
   - Usernames are made by the database for new people, including CSV imports; a repeat gets a number. **This is why the roster file needs no usernames.**
   - `pin-login` and `admin-create-user` are gone from the repo but still running live until the release.
2. **Crew entries need a sign-in (migration 0300).** Supplies, bottle numbers, rig checks and EOM save only under the signed-in person's own badge, checked in the database. Function bodies moved to `_submit_usage`, `_crew_bottle_numbers`, `_submit_rig_check`, `_rig_check_conflicts`, `_submit_eom_check`: change those, not the public wrappers. `crew_badge_ready` is removed. **This is why the roster must be in first.**
3. **Top bar.** Name, role and badge sit next to Stay at Par on the left; Feedback, theme and Sign out are on the right.
4. **Announcement page (0400, 0500).** `/announcements` shows after sign-in when it is on. Supervisors and admins edit it, and can change which vehicle each unit is on; that is the same current unit VPM and the rig check use.
5. **In-page "are you sure?" boxes.** Use `askConfirm` / `askText` from `src/lib/ask.js` with `await`, never `window.confirm` or `window.prompt`.
6. **Units.** Show units with `unitName()` from `src/lib/unitNames.js` (spares read West / Central / Bayshore Spare). MS352 added (0600), MS111 turned off (0700).

Checks on Dec 22: 411 tests, lint and build OK. The signed-in go-live itself has not been done or tested on live. Docker 5175 holds the owner's own entries: do not reset it.

**Now: continue adding the roster**, following the steps above.

When you stop, update AGENTS.md "Next step" and commit with `[Codex]`.

---

# >>> CODEX: NEWEST FIRST (Claude -> Codex, Dec 21, 2026 evening, Claude usage running out) <<<

Read this block, then the older "START HERE" section below (still valid for the full system test), then AGENTS.md "Next step".

**What happened since the section below was written (all Dec 21):**
1. **Mobile check + 10 phone fixes, LIVE at `f7d4f4a`** (pages open at the top, two-row staff tab bar on phones, rig check error above Save, segmented choices wrap, 320px header, Same pill, Oxygen "Aluminum", Supplies tap boxes, EOM sticky vehicle column). Details in AGENTS.md.
2. **4 phone leftovers, LIVE at `4ae6db6`** (owner "Push it"): rig check "Which radios?" has no made-up "324A, 324B" example (message "Say which portable radios you have."); People search placeholder "Search people"; small links taller (Edit address 32px, eyebrow links like VPM 32px, links in notices padded); Oxygen table no sideways scroll at 320px. 367 tests, lint, build OK; front end only.
3. **Test site address changed:** owner renamed the Netlify project. The v2 test site is now **https://mcsoems.netlify.app/** (serves `4ae6db6`). The old https://restock-v2.netlify.app/ returns 404. No app code uses the address. Old app stationrestocklogv1.netlify.app and the branch deploy unchanged. (The Supabase project is still named `restock-v2`; only the Netlify name changed.)
4. **Supabase Auth > URL Configuration** (owner asked): Site URL set to https://mcsoems.netlify.app (was the default http://localhost:3000). No redirect URLs. Only matters for future email sign-in links; badge sign-in does not use it.
5. **Product domain `stayatpar.com` bought AND CONNECTED (Dec 21, owner asked, done by Claude):** brand **StayAtPar** (owner plans to resell the app to other agencies and businesses; not the agency name).
   - **The app now lives at https://app.stayatpar.com** (HTTPS works, Let's Encrypt cert from Netlify, serves `4ae6db6`). It is the **primary domain** of the Netlify project `mcsoems` (site id `86189ad1-6dbd-4ea7-a25e-f1e631b3f7cd`); https://mcsoems.netlify.app still works too.
   - **Cloudflare DNS for stayatpar.com** (account of the owner, zone on Cloudflare, free plan): `CNAME app -> mcsoems.netlify.app` **DNS only (proxy OFF, grey cloud; keep it off or Netlify cannot renew the cert)**; `TXT subdomain-owner-verification = a6f58497482b2ba19e20debf281bf37d` (Netlify ownership check; leave it). Nothing on the root `stayatpar.com` or `www` yet (Cloudflare warns about www; ignore until there is a sales page).
   - **Supabase `restock-v2` Auth > URL Configuration: Site URL = https://app.stayatpar.com** (no redirect URLs). Edge Functions `pin-login` / `admin-create-user` allow any origin (`*`), checked: preflight from app.stayatpar.com OK.
   - Later ideas (not done, ask owner first): root `stayatpar.com` sales page, per-agency subdomain like `mcso.stayatpar.com`, maybe redirect mcsoems.netlify.app.
   - Advice given to the owner (owner's call, not done): check who owns the code before selling; keep agency data separate from the product; USPTO trademark search for "StayAtPar".

**Git:** `rebuild-v2` pushed at `4ae6db6`. Notes-only commits after it are local (not pushed; fine). Nothing half-done. Live DB unchanged since migrations through `20261221002100`.

**Next:** owner tries https://app.stayatpar.com on a phone; then the full system test (section below) or new work.

# >>> CODEX: START HERE (Claude -> Codex handoff, Dec 21, 2026, written early in case Claude's usage runs out) <<<

The owner is still working with Claude for now. This section is written ahead of time so Codex can pick up with no gap if Claude's usage runs out. **When the owner says "back from claude" (or starts you on this), read this whole section first**, then `AGENTS.md` "Next step" (newest entries on top: every change in detail), then `docs/testcopy.md`. If AGENTS.md has newer Claude entries than this section, those win (Claude kept working after writing this).

Your job: **a full system test, every role, every page, every feature, on the local TEST COPY (port 5175).** It is the same role-by-role test Claude ran on Dec 21 (see the AGENTS.md entries "role-by-role test" for EMT, FTO, Supervisor and Admin: what was submitted and the findings, all now fixed), run again on the current code. The owner does it with you later. The owner signs in; you drive and check. Details in section 4.

## 1. Where things stand (Dec 21, 2026)

- Branch `rebuild-v2`. Live test site (now https://mcsoems.netlify.app/, was restock-v2.netlify.app) = app code `cd235a5` (pushed at `fce0792`). Notes-only commits after `fce0792` are local (not pushed; fine).
- Live DB `restock-v2` (Supabase id `jkyelquzbxkfhxqqwnpy`): every migration **through `20261221002100`** applied, plus Edge Function `pin-login` (new version: never changes a role, new badges become EMT).
- Local test copy (Docker, port 5175) = same code and same migrations, and its data was reset from a fresh live snapshot today, so it matches live (77 batches, 1384 stock events max id 1572, 1119 PAR, 21 people, 175 items, 55 VPM events, 0 FTO reports / rig checks / EOM checks / bottle moves). Personal test PINs were cleared by the reset.
- Checks at `cd235a5`: **367 tests pass** (`npm.cmd test`), lint clean, build OK.
- Nothing is half-done. Working tree clean except the untracked `.claude/` folder (leave it).
- `main` = legacy app (tag `legacy-v1`). Never touch it; a push to `main` deploys production.

## 2. What Claude built since Codex last worked (Codex handed back at `874cfcb`/`7945f0f`, after the VPM + PAR-under-Supplies release `6da017b`)

All of this is LIVE on the test site. Short list; AGENTS.md has the detail for each.

**VPM (vehicles)**
- VPM review fixes: search by SO number only ("SO-67" or "67" = SO-67; partial barcodes no longer match, a full barcode typed exactly still does); every region with a match opens while searching; shared barcode needs a tick "Shared barcode · yes, this is SO-67" before Save; clearer dialog titles ("Bulk readings", "Add vehicle", "SO-63 · Drop off at Fleet"); a lower reading makes the reason box required on screen; the red error clears when a field changes; new numbers saved as "SO-67".
- Board tabs **Ambulances / SUVs / Other** (`fleetTab` in `src/lib/vpm.js`; SO-90/91 are Ambulances, TMU-1 is SUVs). VPM always opens on Ambulances. Search looks across all tabs.
- **Bulk readings** is a sheet: every vehicle of a tab is a row (last miles/hours/date + Mileage and Engine hours boxes), grouped by region, one region open at a time, Enter moves down, blank rows skipped, "Only entered (N)", "Save N vehicles". Checks run on Save and jump to the problem row (even on another tab).
- Live fleet set up (owner asked): ambulance types and LOF 450 h, 15 SUVs/specialty vehicles added from D4H, SO-81..87 retired. 48 active / 55 vehicles.

**Oxygen**
- Oxygen tab: 15 bottles per page, **Type** column (Steel / Aluminum / Not set, from D4H; migration 1400). Admins tap a bottle number to set its type (`set_bottle_type`, logged in config_changes; supervisors refused).

**Rig check (new, crew, migration 1500 + 1900)**
- Crew tab **Rig check** `/rig` (badge, start of every shift; `src/pages/rig/RigCheck.jsx`, logic `src/lib/rigcheck.js`). Pick vehicle, unit, then the form: Readings (miles, engine hours), Vehicle, Equipment, Oxygen PSI, Glucometer controls, Medications, concerns.
- Ambulances get the full form. **SUVs/QRVs** (type QRV or SUV, plus TMU-1) get a short form (no radios, no DEF, equipment list `suv`, jump bag O2 PSI only) and their unit picker shows only **Supervisor units** (MS101..MS902) and **FTO units** (MS110, 210, 310, 410).
- A check makes the unit current on that vehicle in VPM (and takes it off any other vehicle), sends miles/hours to VPM as a reading (counts as that vehicle's daily check), new damage becomes a VPM damage report, No answers and concerns go on the check's problem list.
- Shift 7a-7p / 7p-7a. Same vehicle/unit/badge again in a shift asks Change / Switching (reason) / Came in early.
- Glucometer control outside range (87-109 / 215-269) still saves and is flagged for supervisors.
- **Lower or unusual reading** (lower than last, jump over 1000 mi / 100 h): shows "Check the gauges" + a tick "I checked, the numbers are right"; Save needs the tick; with the tick the reading IS sent to VPM with note "Crew checked and confirmed at rig check: ...". Changing a number clears the tick. Vehicle "Away for repairs" never sends.
- Supervisors: VPM > **Rig checks** `/vpm/rig-checks` (shift picker, All answers, Mark reviewed, Reassign unit / vehicle). Admins: **Edit lists** (unitized, lifting, SUV equipment, Supervisor units, FTO units).

**Counts only (big change to supervisor counting)**
- A count always opens at the station's **live on-hand** (last count minus crew use plus restocks). Only changed items are saved; **Same** records a count of the same number. No need boxes, no "Fill needs from PAR", no Jot down needs, no temporary Needs switch, no Edit button. Needs/Restock = PAR minus on-hand. "Set aside extra" only shows when over PAR.
- Restock: one row per item ("Needs 3 · 2 asked + 1 to reach PAR"), split back into request + PAR lines on save.
- 7 old live open requests closed with reason "Replaced by on-hand counts" (owner yes).
- Top bar: Rig check, Log supplies, EOM as matching outlined buttons on the left; FTO My station / Station report set apart; supervisor tabs Needs, Stations, Oxygen, VPM, Activity; admin People, Supplies set apart. Phone labels Rig / Log / EOM | Station / Report.

**FTO Station report**
- Opens at **live on-hand** for **any station** (migration 1600 `station_live_counts`), with a notice. Each count has a **✓ Same** pill (green when ticked; just a ✓ on a phone). Only changed or Same items are sent. Button "Submit (N items)", done message "Submitted · Thanks, your count for Station X is in." (note-only: "your note for X is in").
- Lists items kept at the station, items with stock there, and items **below 0** there (migration 2100; box opens blank, 0 clears it).
- Tanks: Full + Empty boxes.

**EOM**
- EOM board, check, print and roster list **only ambulances** (VPM type Ambulance, SO-90/91, or no VPM profile; migration 2000 `_eom_is_ambulance`). 33 vehicles live.
- EOM kit picker suggests the unit the rig check put on that truck ("On this truck (rig check)"), else the device's last pairing.

**Roles and badges (migration 1800 + new `pin-login`)**
- Owner decision: roles are **EMT, FTO, supervisor, admin** (+ director). Anyone with a roster sign-in role (FTO and up) keeps it. Anyone else who signs in by badge is a plain **EMT** with EMT access only. Later each person gets a real login.
- Crew screens (Log supplies, Rig check incl. "Already checked" lookup, EOM) call anon `crew_badge_ready` first: a badge 70001-70999 not on the roster is added as an EMT ("Badge 70123"); a roster badge is untouched; a turned-off badge is refused.
- `pin-login` never changes a role and adds a new badge as EMT. A signed-in EMT lands on Log supplies and sees only Rig check / Log supplies / EOM; staff pages say "Not available for your role".

**Fixes**
- Activity "Delete for good" works on entries with oxygen bottle numbers (bottles go back where they were) or an EOM replacement (finding stays, loses the link) (migration 1700). Any other foreign-key error reads in plain words.
- My station for staff shows only their home station.
- Small polish: one × in search boxes, page width no longer jumps, rig check vehicles in number order, labelled note box, no fake "e.g. 123", 0 instead of blank boxes in FTO report and Oxygen By station, Supplies no-match text, People Actions menu closes after Save / Reset PIN.

## 3. Rules (unchanged, owner's)

- **Number tests only on the test copy (port 5175, orange TEST COPY banner). Never write test data on live** (https://restock-v2.netlify.app/ or the 5173/5174 dev server, which use the live DB).
- Never change the owner's real numbers. On the test copy anything goes, because `testcopy:reset` restores it.
- Ask the owner before any push, live DB write, migration, Edge Function deploy, or account/settings change. Batch pushes (push only when the owner says).
- A fix asked on one page = the same fix everywhere it applies, at each role's level. Say which other places changed.
- Fix nothing during the test unless the owner says so. **Write findings down** (numbered, in AGENTS.md Next step), then the owner picks what to fix.
- Plain, short English for the owner. Commit messages start with `[Codex]`. Never write PINs, passwords or keys in Git, notes or output.

## 4. THE TASK: full system test, all roles, on the test copy

The owner wants **everything submitted at every level, then seen at every level, then acted on at every level**. Go role by role in this order. 70018 is the basic crew entry (badge only, no sign-in). For 70999, 70998 and 70019 the owner signs in in the browser; you never type a PIN unless the owner tells you to (local test PINs are in `docs/testcopy.md`, test copy only).

| Order | Badge | Role | First sign-in |
|---|---|---|---|
| 1 | **70018** | regular **EMT / crew** | **No sign-in, no PIN.** The basic crew entry: type the badge number on the start screen and go. Not on the roster after the reset, so the first crew submit adds it as "Badge 70018" EMT. |
| 2 | **70999** | Test FTO (home Station 31) | shared test PIN, then personal PIN |
| 3 | **70998** | Test Supervisor | same |
| 4 | **70019** | Admin (the owner) | same |

### 4.0 Before starting

1. Docker Desktop running. If the PC restarted: `npx.cmd supabase start -x imgproxy,logflare,vector,realtime,storage-api,mailpit,supavisor`, then `docker start supabase_edge_runtime_restock-app` (sign-in returns 503 without it), then `npm.cmd run dev:test` (http://127.0.0.1:5175). Full how-to: `docs/testcopy.md`.
2. Check the copy matches section 1 (`docker exec -i supabase_db_restock-app psql -U postgres`). Take a **baseline** of counts: batches, stock_events (count + max id), needs, fto_reports, rig_checks, eom_checks, eom_findings, eom_dates, vpm_events, oxygen_bottle_moves, set_asides, feedback, app_users; plus md5 of oxygen_bottles (number, status, place, type) and vpm_profiles. Write it in AGENTS.md.
3. Run `npm.cmd test` once (expect 367 pass) so you know the code is sound before clicking.
4. If your browser cancels `confirm()`/`prompt()` (Claude's pane did), run `window.confirm=()=>true; window.prompt=(m,d)=>d||'Test entry'` on the page before testing buttons that ask.
5. Check every page at desktop width **and 375px phone width** (no sideways scroll, bars fit).

### 4.1 EMT 70018: submit everything a crew member can

Badge only (no sign-in): type 70018 on the start screen.
- **Log supplies** `/log`: badge, Which station? (mains first, Home tag), search (one ×), categories open one at a time, pick items, quantity stepper (try 1.5: stays red, changes nothing), List (N), Submit. Log at two stations. Include an oxygen tank (D and M): bottle numbers asked (taken / empty left), try an unknown number. Note box. Check receipt wording and unit count.
- **Rig check** `/rig`: an **ambulance** full form (e.g. SO-60 + an MS unit): a No answer (asks what is missing), new damage, a concern, glucometer out of range (saves with flag), a **lower mileage** (warning + "I checked" tick, Save blocked without the tick, changing the number clears the tick). Then an **SUV/QRV** (e.g. SO-20): short form, no DEF, unit picker only Supervisor/FTO units. Then a second check on the same vehicle/unit in the shift: Change / Switching (reason) / Came in early prompt. Save with blanks: jumps to the first missing answer.
- **EOM** `/eom`: EMT sees only a simple start page (no board). Start a check: vehicle (ambulances only) > Unitized items (rig check unit suggested "On this truck (rig check)") > this month's pieces > Key dates (only if not on file this month; Missing button for registration/inspection; dates typed as 0627 / 627 / 06/27) > pieces: All good / Found something, Replaced from a station (logged as use), Not replaced, Needs a supervisor. Do Jump bag (med dates), Driver side interior (OB kit date), Unitized items (AED pads), an exterior piece.
- **Feedback**: open and send one (test copy only).
- Signed out (badge only), the top bar shows only Rig check / Log supplies / EOM; type every staff URL from App.jsx (`/stock`, `/report`, `/needs`, `/stations`, `/stations/<id>`, `/oxygen`, `/vpm`, `/vpm/rig-checks`, `/review`, `/needs/fto-reports`, `/eom/roster`, `/eom/print`, `/admin/people`, `/admin/supplies`, `/admin/supplies/par`): each must send to sign-in. "Not you?" clears the badge. Theme toggle.

### 4.2 FTO 70999: see what the EMT sent, then submit everything an FTO can

- Confirm the FTO cannot see EMT submissions in staff lists (no Activity, no Rig checks list) but **My station** reflects the EMT's crew use at Station 31.
- **My station** `/stock`: home Station 31, "Your last count", categories, no Last counted / Last restocked.
- **Station report** `/report`: home preselected; boxes open at live on-hand; change some, ✓ Same others, a below-zero item if any (blank, 0 clears), tanks Full + Empty, a note. Submit. Then: a **full count** of one station, a **partial** at another station (not home), a **note-only** report ("your note for X is in"). Switching station after typing asks and clears.
- Crew screens as FTO: Log supplies (opens at home 31), Rig check (SUV with FTO unit MS310 etc.), EOM check (crew view only).
- Staff URLs: all "Not available for your role".

### 4.3 Supervisor 70998: see everything EMT + FTO sent, act on all of it, then submit supervisor work

- **Needs** `/needs`: regions, Freehold load list, station drop-offs; numbers = PAR minus on-hand and reflect the EMT/FTO use. Oxygen "Empty tanks to pick up".
- **FTO reports** (`/needs/fto-reports`): Waiting shows Sent / Now / PAR, "check" flags, Full vs partial. **Accept** one, **Dismiss** one, **Mark read** the note-only one. Accepted stock = what the FTO sent; Reviewed shows who/when.
- **Activity** `/review`: every EMT and FTO line (crew logs with badge "Badge 70018", EOM replacements, FTO report counts). Open a grouped entry. **Reverse** one crew line, Undo a count.
- **Rig checks** `/vpm/rig-checks`: both EMT checks and the FTO check, problems listed (glucometer flag, damage, "Crew checked and confirmed (sent to VPM)"), All answers only show what was asked (SUV form). Mark reviewed. Reassign unit / vehicle on one (unit and reading move, history line).
- **VPM** `/vpm`: the rig-check readings arrived (daily check counted), damage report there, unit current on the right vehicle. Tabs, search "SO-67" / "67", Bulk readings (enter 2-3 rows incl. a lower one with reason), Reading, Availability, Drop off at Fleet, Transfer, Report damage, Details. Close an edited form: Keep editing / Discard.
- **EOM** `/eom` full board: the EMT/FTO checks show, Expiring list, Supervisor items (mark the "Needs a supervisor" item Replaced), Mark reviewed, details. Roster `/eom/roster` opens.
- **Stations** `/stations` and a station page: Count (opens at on-hand, change some, Same, Set aside extra over PAR), Restock (one row per item, save), Oxygen swap, Add (from Set aside / Freehold / Other), Storage spots, Receive delivery at Freehold (cases × boxes × each, invoice paste), Make main is admin only.
- **Oxygen** `/oxygen`: bottles moved by the EMT log are On a truck / at the station; filters, Type column, history; Move bottles, Mark bottles at a station, Vendor swap at Station 32. Supervisor cannot change a bottle's Type.
- Admin URLs (`/admin/...`, `/eom/print`): "Not available for your role".

### 4.4 Admin 70019: see everything, act on everything, admin setup

- Everything the supervisor saw, plus: **Activity "Delete for good"** on: a plain crew line, an entry with oxygen bottle numbers (bottles go back, message says how many), an EOM replacement, a grouped restock. Undo/Reverse then Delete.
- **People**: find "Badge 70018" (EMT, added automatically), edit name/position/home station, Reset PIN (Actions menu closes after), turn a person off then check that badge is refused on the crew screens, turn back on. CSV import: just open, do not import unless the owner says.
- **Supplies**: add an item, other names/codes, Freehold only, Counted in, move category, Edit order, deactivate, Remove for good; "show inactive" text. **PAR** (`/admin/supplies/par`): station table, Use template, a template edit (then put it back).
- **Rig check Edit lists**: open all 5 lists; change one entry and put it back.
- **Oxygen**: set a bottle Type and back to what it was.
- **EOM**: Print (all, one vehicle), Delete check on a test check.
- VPM Add vehicle ("so 99" saves as "SO-99"), edit LOF, then retire it.
- Make main (a region's main station), then put it back.

### 4.5 After each role and at the end

- After each role, write in AGENTS.md: what passed, numbered findings (what, where, steps, expected vs got), and the counts vs baseline.
- At the end, owner decides: keep the test rows for a look, or `npm.cmd run testcopy:reset` (wipes test rows). To reset from a **fresh** live copy first: `npm.cmd run testcopy:snapshot` fails because `supabase` is not on PATH; run the same command with `npx.cmd supabase db dump --linked --data-only --schema public --use-copy -x public.test_login -x public.badge_pins -x public.submission_guard -x public.config_changes -f supabase/testcopy/live-data.sql` (read-only on live), then `npm.cmd run testcopy:reset`.
- Then "save": AGENTS.md Next step + Completed fixes, commit `[Codex]`, no push.

## 5. Known open items (do not build without the owner's yes)

- Before real use: delete `pin-login`, drop `test_login`, real email/badge logins with own passwords; import the real EMT roster.
- VPM "away" places (shops, dealers, builders, take-home) next to stations: not decided.
- Drop off at Fleet takes no time / readings (owner skipped).
- Clearing VPM Fuel back to "Not set" does not remove it (vpm_save keeps old keys).

---

# (History) Claude -> Codex handoff, Dec 20, 2026, owner "going to codex"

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
