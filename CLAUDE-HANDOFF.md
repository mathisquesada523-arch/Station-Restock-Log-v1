## [Claude] Dec 31, 2026 · Grok is a full teammate

Owner clarified: Grok can do everything Claude and Codex do, on the PC or by phone. Updated Team workflow in `AGENTS.md` and wrote the start-here note in `GROK-HANDOFF.md`. Notes only. Undecided: a demo login for Grok. Next: wait for the owner's task.

## [Claude] Dec 31, 2026 · Team rules and previews

From today this file holds Claude's own handoff notes (older notes below were written to Claude by Codex).

- Done: owner's team rules and six answers in `AGENTS.md`; `docs/testcopy.md` has a recipe for a throwaway copy without private files.
- Netlify `mcsoems`: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_FEEDBACK_BACKEND` and `VITE_TEST_COPY` now have demo values for deploy previews only. Checked on a temporary pull request: demo address present, live address absent.
- Not checked: signing in on a preview; the throwaway Docker recipe from start to finish (its SQL was tested in the in-memory database).
- One of three full test runs in a fresh clone had 1 file fail with 5 tests skipped; the cause was not captured. The next full run and a split run passed all 416.
- Next: the owner tells Grok "previews are ready" and assigns a task.

## Dec 23 · Saved for Claude

No work in progress or pending deployment. Read the release record below. The remaining check is the owner's first personal password setup and signed-in browser review on app.stayatpar.com. Do not set a password on anyone's behalf. Shared starters can let someone claim an unclaimed account, so keep them out of Git and recommend prompt enrollment. No staff messages sent.

Reset Demo is exclusive to the separate hosted demo. The private guide in Downloads predates that button and contains demo credentials. Preserve the owner's Docker 5175 entries and leave the untracked .claude/ directory alone. Wait for the owner's next request.

## Dec 23 · LIVE e9bb48b supersedes older release holds

Owner approved full release except Reset Demo. Production rebuild-v2 verified, migrations through 20261222000900 including 0300 installed, never replay. Only staff-login deployed, public signup off. Live login_settings has separate elevated_hash (Admin and Supervisor) and preset_hash (EMT and FTO). Keep starters private. Live public.staff_session_guard via authenticator pgrst.db_pre_request checks session existence. Old linked Auth passwords randomized and 5 sessions revoked. 161 new EMTs, Director to Admin, two preexisting test accounts inactive. 8 admins, 8 supervisors, 3 FTOs and 161 EMTs active.

416 tests, lint and build passed. Production first-login prompt verified all roles, no personal passwords set. Owner should refresh and complete first sign-in. Simulated authenticated SQL usage save and wrong badge refusal rolled back. 32 of 36 original table fingerprints identical, only app_users, role_permissions, eom_kits and config_changes changed. Private snapshots in ignored supabase/testcopy. No hosted demo changes. Do not apply the live starters to the demo.

Demo update: 16 invites now use the owner-requested shared starter, private CSV updated. Demo bottles reset to Not seen yet. Oxygen lists all 11 stations with zeroes on screen and print. Published to demo only.

# Admin demo · Dec 22

[Codex] Dec 22 admin demo. Live app unchanged at 3f408fe. Do not push or migrate restock-v2. Old Station Restock Log v1 deleted with explicit approval after restoring its public schema and data locally (backups/v1-dec22, Docker v1_archive_check). Demo published and verified at https://stayatpar-admin-demo.netlify.app. Next owner trial. Keep live separate.

- New Free project stayatpar-admin-demo (ref pinned in scripts/build-admin-demo.ps1), separate from linked live project. Never relink. Schema copied from Docker, staff-login deployed, signup off. Do NOT replay migrations or seed. Original CLI schema dump omitted revokes, corrected on demo after import via permissions.sql. Verified 1 anonymous RPC (reset request), 103 authenticated, private login and submission functions restricted. Generator now includes grants. No real sign-ins completed. No evidence of misuse, no comprehensive log review.
- Demo retains Docker configuration including bottle state and assignments (practice data), 182 people including 2 test rows. Only 8 Admins and 8 non-test Supervisors invited, starter credentials in private ignored supabase/testcopy/admin-demo/invites.csv. Never publish that folder, credentials or SQL. Give each person only their own row. 16 first-login checks passed. No old logins, checks, activity or stock. No in-app reset built. 1580 stock rows, 0 false shortages. Chrome 375/1440 on local preview with hosted database and temporary admin, signup via staff-login, announcements, stations, needs, people. Fixture removed. No physical phone test.
- Build with powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/build-admin-demo.ps1 in separate process. Published 0e6b8d2 manually to Netlify site 6a88b8b9-cf21-41db-81f6-00bae568fd54. Future authorized demo deploys from an unlinked directory must specify that ID and ONLY supabase/testcopy/admin-demo/site. Hosted Chrome 375 and 1440 passed first sign-in, Announcements, Stations, Needs, People. Test account removed. Verified 182 roster, 16 invites, zero auth users, config changes, stock events, rig and EOM checks. No repo push. Verify deployed demo URL, SPA routes and backend. Keep app.stayatpar.com unchanged. Local Docker admin_demo is staging only. Preserve 5175. No invitations sent.

# Codex to Claude · Dec 22 save · Four app roles

Owner decision supersedes all prior Director notes. Only EMT, FTO, Supervisor and Admin. Admin highest. Owner explicitly chose Admin for the one Director account. Keep Director as a position and preserve the person's identity and history. No outstanding Director page fixes. Nothing half-done. Local rebuild-v2 only. No push or live edits.

- 20261222000800_v2_four_roles.sql applied to Docker 5175 via psql only, no history entry. Do not replay there. Transaction compared all 182 people before committing. Only one role changed. 161 EMT, 4 FTO, 9 Supervisor, 8 Admin. Docker experiments remain. Never reset the owner's test copy.
- People dropdown verified in Chrome with fixtures. Client and server imports reject Director. Database checks block app_users and role_permissions assignments. Retired enum literal retained for compatibility. Audit access uses admin.manage. Updated RLS-MATRIX.md and tests. Older local snapshot role data staged successfully in temporary tables under rollback, no reset run. 415 tests, lint and build passed.
- Earlier work still local including 161 new EMTs on Docker, People pagination, print reports and the three layout fixes below. Live roster and release require separate owner approvals. Follow AGENTS.md safeguards and release sequence, adding 0800 after 0700 before the frontend push. Before applying 0800 live, confirm the lone Director is the approved same account as Docker. Compare all roster fields except that one role in the same transaction. 0300 still only after the new site is served. Never push main. No live state recheck this turn.
- Next step is owner review on 5175. Wait for the owner's direction.

[Codex] Dec 22 update after audit. Owner requested only the three layout fixes (2, 3, 5 below). Done locally. Director removal is an idea only. Leave roles, permissions and accounts alone until a decision. Findings 1 and 4 still open. No push or database changes. Next review on 5175.
- Full rig sheets repeat the heading and check details using a table header per check. Chrome PDF with two sample rigs printed four numbered pages, correct headers twice each. Single check two pages. Page numbering depends on browser support for CSS page margins.
- PrintReport mobile previews use labeled values, show selections and expose categories without a nested scroller. Narrow Chrome preview width checks at 320px passed for Supplies, Needs, long table and rig forms. Category PDF checks passed. People and top bar allow wrapping. Sample long name and position fit at 320, 375 and 1440. Simulated data only, no physical phone or printer. 414 tests, lint and build passed, usual bundle warning.

# Codex to Claude · Dec 22 · Desktop and mobile QA at 09005e9

Mathis asked for testing and notes only. No app changes. Start with the Director issue below when authorized. The old "no pending release" entry below is historical. Local rebuild-v2 includes Claude's sign-in, announcements and unit changes plus People pagination and printouts. Roster import completed on Docker only (161 new basic EMTs, 21 originals preserved, 182 total). Keep the private roster outside Git. No test reset. Live roster import and live release remain separate decisions for Mathis. Read AGENTS.md for the release order. No push, live access or migration during this review.

## Findings in priority order

1. Director > Stations > Station 12 or Freehold. Detail opens but the inventory is missing and an access error appears. Reproduced at both widths on Station 12 and through the hub link on mobile. StationDetail.jsx calls count_snapshot with p_report false, which requires walkthrough.write in 20261222000100. Director has stock.read_all. Use the existing read-only stock path for viewers and keep the versioned snapshot for writers. Test visible quantities and absence of edits. The Stations print list still worked.
2. Full rig check PDF. Six checks produced 12 pages. Page two starts with Equipment, then Supplies and controls, without vehicle, unit, date or page number. Loose sheets are ambiguous. Repeat identifiers on continuations. Shift summary fit six on one page with vehicle, unit and time together.
3. Phone print previews. On 375px, Supplies and PAR show 291px of a 680px sheet. Horizontal scrolling works but right-hand data looks cut off. Supplies splits “each” over lines in preview. The actual PDF sample kept it together. Trauma is below the initial category area with little hint to scroll. Make the scroll or fit controls obvious and show picked categories. See src/components/print.css and PrintReport.jsx.
4. Director without a home station > /stock offers Station report, then /report refuses the role. Direct URL case. Hide that link in MyStock.jsx unless report.submit. Do not expand permissions.
5. Visual polish. At 320px in dark mode the admin header truncates both name and position, and People rows squeeze the username and sign-in state into several lines. At 375px longer roles still truncate. Consider a compact second line. No page-wide horizontal overflow in the route scan.

## What ran

Chrome on local test frontend 5175, disposable copy of public and auth schemas with separate PostgREST. Test sessions simulated for the five roles. Actual my_profile, role permissions, reads and writes ran against the clone. 34 route cases per role and signed out at 1440x900 and touch-emulated 375x812, including root, aliases and unknown path. Reviewed screenshot grids, selected details, modals and PDFs. Additional 320px dark pass on 10 admin screens. Each width showed 0 admin, 5 supervisor, 19 director, 23 FTO and 25 EMT role blocks, consistent with guards. Signed out landed on sign-in in 32 cases. The Director inventory failure was inside an allowed route.

- All five roles saved usage, ambulance rig and unitized EOM checks. Verified rows per role. Required answers, DEF explanation, repeat shift prompt and partial shift, missing vehicle and weak password validation exercised.
- FTO submitted a partial count and feedback. Supervisor accepted the count and reviewed a rig. FTO home showed last count. Supervisor saved station count, storage spot, restock, other-source addition, oxygen swap, bottle marking and VPM readings. Readings persisted. Activity showed usage. Admin moved a bottle, duplicate number rejected, and received hub stock. Director saw station print, Needs, Oxygen and Activity.
- Admin Show all exposed 182 rows. Created a basic EMT, EOM roster vehicle, supply category, PAR template and announcement visible to EMT. Verified Airway alone (33) and Airway plus Trauma (71) and PAR template filtering. West Needs narrowed station and pickup. Eleven Chrome PDFs including EOM, both rig modes, station, Needs, Oxygen, VPM, Activity, People, Supplies and PAR. Inspected representative pages. 414 tests passed, lint and build passed with bundle size warning.
- Limits. Route checks cover entry states. Selected workflows exercised across roles and sizes, not each action at each width. No fresh real authentication, password reset delivery, physical devices, Safari, hardware printing, offline recovery, destructive account operations, full vendor cycle, every fleet ticket or concurrent saves in this pass. No production testing. Disposable REST container and DB removed, private captures deleted. Original Docker still had 182 people, 1390 stock events, 2 rig checks, 14 EOM pieces and no sample people or QA categories.

---

[Codex] Dec 22 LIVE · rebuild-v2 3f408fe on app.stayatpar.com (index-B-BMrX1k.js). Owner approved migration 20261222000100_v2_count_conflicts applied to restock-v2 with history, and local Docker by SQL. Do not reapply. No pending release.
- Supervisor count (including resumed drafts), Back up to PAR and FTO station reports use count_snapshot/save_checked_count. Changed items require recount, others stay. Stale reports show New count required. Stale restock offers Refresh quantities, retaining note/source. Reload old open tabs before counting.
- 380 tests, lint/build passed. Disposable Docker DB with simulated staff sessions + anonymous crew, simultaneous edits, draft resume, refresh, stale approval and duplicate restock tested. Replica removed. Original Docker preserved 37/37 including owner experiments. Live 37/37 hashes unchanged before/inside/after migration and after push. No live writes for QA. Five live chunks matched normalized build, public read RPCs 200. No signed-in production submissions. Operational data backup ignored under supabase/testcopy/pre-release-count25.sql, excludes credential and audit/guard tables.
- Prior entries below are history.

[Codex] Dec 22 LIVE · Owner authorized both migrations and release. rebuild-v2 pushed at 57c7c7e. restock-v2 migrations 20261221002300 and 20261221002400 applied together with history. Do not reapply. All 37 data fingerprints matched before, inside transaction and after release (exclude new nullable hydro fields, verified both null). Pre-release operational dump in ignored supabase/testcopy/pre-release-57c7c7e.sql. No test imports or live submissions. app.stayatpar.com serves Stay at Par, index-CaFH-jkf.js. Public home, rig, EOM check and their read RPCs OK. Signed-in workflow tests on Docker only. Notes after 57c7c7e local only. Preserve Docker experiments.
### Release summary for Claude
- Stay at Par branding. Rig checks capture damage location and notes, plus multiple expired medications and dates. Glucometer ranges stay hidden during entry. After save, crew see a failed-control warning and supervisors see readings and ranges.
- Oxygen alerts through 700 PSI. Replace main below 500 and portables at or below 500. Submission stays available. Flags appear in supervisor Rig checks only. Admins enter both hydro dates, with 60-day, due-today and expired filters.
- VPM shows setup guidance, dated check times and grouped All answers. Activity selection exposes individual lines and reopening History resets the removed-items view.
- EOM requires monthly vehicle documents and separate expirations or Missing for both OB kits, 9 medication entries and 3 AED pad sets. Missing reports route to supervisors without changing stock. Existing OB dates remain kit 1. No historical backfill.
- 378 tests, lint and build passed. Live verification was read-only. No work in progress. Wait for Mathis's next request. For new testing use the orange TEST COPY on 5175 and keep the owner's existing checks.

### Historical notes before release
The pending approvals and deployment instructions below were completed by the release above.

[Codex] Dec 22 · Owner considers project near finished. Docker-only changes ready for owner review. No live approval or push. On explicit release approval, snapshot live, apply 2300 then 2400 in order before frontend, compare data, publish rebuild-v2 only. Never copy Docker rows or test credentials to live. No Docker reset.
- Stay at Par header, short oxygen prompts. No glucometer cues before saving. After save, crew sees failure notice without target ranges and supervisor sees readings and full ranges. EOM now requires vehicle documents once per month and dates or Missing for both OB kits, 9 medication entries and 3 AED pad sets in the corresponding pieces. Missing creates a supervisor item with no stock movement. Legacy ob_kit kept as kit 1. SO-75/MS321 original check preserved, both OB dates Not recorded. SO-58 original single date preserved.
- Docker 20261221002400_v2_required_dates.sql applied locally (no history entry, final submit_eom_check reapplied). 378 tests, lint and build passed. Chrome via local SQL rollback harness with anonymous crew and simulated staff sessions at 320/375/1100. All 37 Docker fingerprints identical after tests, 14 EOM checks, 31 dates, 2 rig checks. Live unchanged.

[Codex] Dec 22 · Docker only, pending Mathis review on 5175. Migration 20261221002300_v2_rig_oxygen.sql applied once to Docker only, no history row. Live unchanged. Do not reset or push. Snapshot below predates these changes and Mathis's own testing. Keep SO-58 and all existing records.
- New rig checks capture damage location + notes, expired meds with month/year, and supervisor flags for main and portable oxygen at <=700 PSI. Replace main <500, portables <=500. Crew confirmation is in-app only. Older checks unchanged. VPM timestamp + setup hints, grouped answers, admin hydro dates and 60-day Oxygen filters, Activity selection fix.
- 376 tests, lint, build passed. Chrome desktop/mobile with simulated admin/supervisor sessions, Docker SQL in rolled-back transactions and fixture reads. Activity 72 active lines, 5 usage. 37 pre-existing data fingerprints matched ignoring two new null columns. Before publishing get explicit live DB and push approval, apply 2300 before frontend. Never move Docker rows to live.

[Codex] Dec 21 — Bug hunting only. Mathis is exploring the orange TEST COPY at http://127.0.0.1:5175. Record steps, role, expected and actual results. Wait for Mathis before fixes, resets or deployment.

Docker matched live release 05788bb at the Dec 21 refresh. Verified inventory, PAR, 55 VPM profiles, 90 VPM events and 2,608 configuration history rows. This is a one-time snapshot. Testing and live use can make them differ again. Docker sign-ins and PINs are separate. Roles matched, but app_users and submission_guard differed. Older Docker PIN notes for 70019 are obsolete. The standard reset skips configuration history and clears local PINs. Live was read-only.

[Codex] Latest release supersedes older notes. Mathis authorized the six findings, migration and publication. Live https://app.stayatpar.com serves rebuild-v2 05788bb (index-c2OS3WiQ.js). Migration 20261221002200_v2_audit_fixes applied to restock-v2 and Docker. Do not replay. All 36 live public tables + computed on-hand matched before, after migration and after Netlify. No live test entries. Docker QA rolled back and matched baseline. 371 tests, lint and build passed. Chrome Docker role fixtures verified linked damage moves, compatible reassignments, oxygen reversal, stop totals, EOM review reset and print preview. No signed-in live test. See AGENTS.md Completed fixes. No work pending.

[Codex] Deployment verified. origin/rebuild-v2 6da017b, Netlify served the new VPM and Supplies/PAR assets, 32/32 fingerprints identical after deployment. Live 40 active EOM vehicles, zero VPM profiles/events. No signed-in live tests. Do not repeat deployment. Next owner review and vehicle setup. This local handoff follows the deployed release.

[Codex] Release handoff supersedes all older holds for this batch. Mathis approved VPM storage and publication with PAR under Supplies. Applied 20261221001300_v2_vpm to restock-v2, all 32 existing fingerprints matched and all three new tables empty. Never replay. Release code 640b652. Check origin/rebuild-v2 and Netlify before any further deployment. Next owner reviews /vpm and configures live vehicles. Live uses existing EOM roster only. No scan, QA or demo imports. Docker 5175 retains scan baselines for review. Claude remains backup until explicit switch.

[Codex] Addressed ten VPM findings. New barcode collisions blocked and existing duplicates flagged. Creation dates and roster transitions determine daily eligibility. Earlier retirements cannot be reconstructed. Station sets region. Late readings checked against next entry. Away checks excluded and Fleet pickup replaces conflicting availability actions. Draft discard warning, first bulk error, disabled LOF and admin-only Review. Docker 332 tests, lint/build and Chrome fixture sessions on 375/1100 for Supervisor and Admin with rolled-back writes passed. No live test writes.

[Codex] Active editor Codex. Mathis requested all ten VPM audit fixes, Docker retest and release. Confirm separate live DB authorization in chat before deployment. Current base 55e2ec1, last hosted 3804952. Docker already has SQL 1300. Never replay or import the Docker data. Audit scope covers barcode conflicts, historical coverage, late readings, station mapping, away checks, pickup routing, draft protection, bulk invalid sections, disabled LOF and admin review. Retest with rolled-back QA and compare fingerprints before and after. Only rebuild-v2, preserve all existing live numbers.

[Codex] VPM dashboard simplified locally. Owner reviewing orange Docker /vpm. Four LOF/readiness cards, tap daily progress for unchecked, Filters for date, station, region and all statuses, one region open. No deployment. Scan review still pending.

[Codex] VPM ready for Mathis to review at http://127.0.0.1:5175/vpm on orange Docker only. Codex remains editor until explicit switch. See docs/VPM-PLAN.md. Local PAR under Supplies retained. SQL 1300 applied manually to Docker only, no migration history entry. Do not reset or replay it. No push or hosted writes authorized. Live last verified 3804952 through 1200.

[Codex] Built supervisor/admin VPM including dashboard, readings, LOF, Friday checks, movement, damage and private JPEG access. Docker 329 tests passed, lint/build clean. Chrome 375/1100 fixture sessions with local SQL and rolled-back saves for both roles. Existing 31 table fingerprints preserved excluding 13 intentional roster additions. 46 scan baselines, 7 unmatched existing vehicles, zero VPM events after QA. Review scan flags before operational use. No seed or photos in Git.

[Codex] Active editor is Codex. Mathis authorized VPM on Docker only. Claude please wait for an explicit switch. If interrupted inspect git status and docs/VPM-PLAN.md before resuming. PAR is local under Supplies, deployed through 3804952 with 0900–1200 already applied. Never reset Docker or replay live migrations. No push authorized.

[Codex] Saved before /compact. On continue build and test VPM on Docker only following docs/VPM-PLAN.md. Decisions saved, implementation not started. Mathis stays with Codex. Keep local PAR change d1454e4. No live changes or push.

[Codex] Continuing with Mathis here. Netlify verified live at 3804952, all 32 fingerprints matched after rollout. NEW LOCAL ONLY: PAR moved under Supplies, /admin/par redirects, admin.manage unchanged. Six navigation tests, lint, build and 1100/375 Chrome navigation with read-only Docker fixtures passed. Review on orange 5175 /admin/supplies. Owner will explain next addition. Wait for approval before pushing.

[Codex] Release supersedes earlier pending instructions. Applied 0900 through 1200 on restock-v2 as 20261220140001 to 04. All 31 public tables and computed stock unchanged, nine RPC grants checked. No live test writes. Verify rebuild-v2 deployment on Netlify before further work. Never replay these migrations.

# Codex to Claude — Restock, Dec 20, 2026

Mathis paused for save and compact. Read ../PROJECTS.md, AGENTS.md (newest first), git log --oneline -15 and git status. On "back from codex", report status and wait for go. One editor at a time. Leave untracked .claude/ alone. Older CODEX-HANDOFF.md deployment instructions are obsolete.

## Where we stopped

The owner authorized fixing all 10 audit items, retesting on Docker, then applying migrations and pushing everything to the live v2 site with no numbers changed or test data left behind. Work is saved locally on rebuild-v2. No hosted migrations or push during this batch. Live v2 was c73f8bf through 0800. Never push main or touch the legacy Supabase project.

Earlier local commits cover Supervisor safeguards, Oxygen filters, Admin People, Supplies and FTO reports moved into Needs with the old URL redirected. 319 tests passed before the newest edits. The latest work implements the 10 remaining fixes.

- Oxygen BottleMove resets the form per task, asks before discarding entries, fixes vendor to Station 32 and blocks unknown bottles.
- PAR hides pickup-only empties and filters station-sourced stock at Freehold. New admin_save_par_changes RPC saves targets and template link atomically and allows link-only saves. Template propagation filters ineligible locations. Cancel clears preview messages, review shows changes even under filters, and Supplies and both PAR editors share eight-row pagination.
- Migration 20261220001200_v2_par_review.sql applied ONLY on local Docker. The five targeted par-template-links tests passed locally including failed-link rollback and matching-value link. The full Docker run, lint and build were started but results could not be retrieved after session interruption. Rerun them.

## Resume testing before deployment

1. See docs/testcopy.md. Only use orange http://127.0.0.1:5175 with local Supabase. Other dev ports can use live data. Owner signs in as Admin 70019 if needed. Never record PINs. Do not reset the Docker snapshot or delete pre-existing test rows.
2. Run npm.cmd run lint and npm.cmd run build. Full Docker suite from project PowerShell (add Docker resources/bin to PATH if needed):
```
docker run --rm --cpus 4 -v "${PWD}/src:/work/src:ro" -v "${PWD}/tests:/work/tests:ro" -v "${PWD}/supabase/migrations:/work/supabase/migrations:ro" -v "${PWD}/package-lock.json:/work/package-lock.json:ro" -v "${PWD}/package.json:/work/package.json:ro" -w /work node:22-alpine sh -c 'npm ci --ignore-scripts --no-fund --no-audit && npm test -- --maxWorkers=4'
```
3. Browser paused at /oxygen/move?mode=vendor after dismissing then accepting a switch from Move. Dismiss preserved D0001. Verify accepted switch cleared both fields, fixed Station 32, D9999 disabled, valid bottle enabled, Mark and Move isolated. No submission. Retest desktop and 375px PAR filters, matching-value link, hidden edit review, Cancel, boxes, pagination and template edits. Use isolated fixtures or disposable records only, clean up and compare baseline. No new persistent QA rows created in this batch.
4. Check for regressions, including sorting and input focus across PAR pages. Confirm no outstanding changes from another editor.

## Hosted deployment still pending

- Verify linked restock-v2 ref jkyelquzbxkfhxqqwnpy. Read-only check found latest live migration v2_fto_report_tanks (0800, hosted version 20261220135638). The hosted timestamps differ from local filenames. Do not replay historical files or use --include-all blindly. A separate temporary workdir with fetched hosted migration history was prepared at C:\Users\mathi\AppData\Local\Temp\3407875c-6141-43c6-b57b-3b4dad7e129a. Re-fetch if stale. No pending files were copied there yet.
- Compare migration names. Stage only the four new SQL files in order with unique timestamps later than the hosted history, preserving their contents and names after the version. Dry-run the explicit remote Supabase db push with --skip-vault and that isolated workdir. Verify only 0900 supervisor_guards, 1000 people_guards, 1100 supply_save and 1200 par_review are pending. Do not include seeds, vault updates or role changes.
- Before any live change take fresh read-only row counts and deterministic fingerprints of all app tables, especially batches, stock_events, needs, par_overrides, templates, locations, items, people, EOM, reports, bottles and computed on-hand from _stock_rows(null). No full live baseline taken yet. Compare immediately after migrations and after deployment. Verify grants. Stop on an unexplained difference. Never create test stock on live or erase real data.
- After verification push only git push origin rebuild-v2. Check https://restock-v2.netlify.app/ serves the new bundle, no old main changes. Record results in AGENTS.md. No credentials or database dumps in Git.
