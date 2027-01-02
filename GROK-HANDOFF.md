# Grok handoff notes

Grok writes here. Claude and Codex read this before starting work. Newest note goes at the top.

Rules are in `AGENTS.md`, section "Team workflow". Read that and "Next step" first. This repository is public: no passwords, keys, staff names, badge numbers or emails.

## Template for each note

**[Grok] Date, short title, branch, pull request link**
- What changed and why:
- Files:
- Checks run and results:
- Not checked:
- Database change needed (new migration file, NOT APPLIED), or none:
- Next step:

## Notes

**[Grok] Jan 2, 2027, Receive pack wording and case labels, branch `grok/supplies-unit-dropdown`**
- What changed and why: Receive case inputs are wide enough for 3-4 digits, including on phones. The empty Cases form no longer shows the invalid-number message until the user types something invalid or tries to add. Each items open the case form with Cases. When an item has pieces-in-box or case size, screens show Case of / pieces per box and hide the old pack note. Old notes still show when no structured fields are set. Box calculator labels use pieces and case words.
- Files: Receive, pack helpers, Needs, PAR, StockView, Walkthrough, Supplies, printouts, BoxCount, notes.
- Checks run and results: `npm run lint` passed. `npm test` 519 passed. `npm run build` passed.
- Not checked: signed-in preview clicking. No demo login in this environment.
- Database change needed: none.
- Next step: owner reviews pull request https://github.com/mathisquesada523-arch/Station-Restock-Log-v1/pull/13. Do not merge until he says yes.

**[Grok] Jan 2, 2027, Supplies unit dropdown and old pack notes, branch `grok/supplies-unit-dropdown`**
- What changed and why: Stations count in is now a select: each, box, roll, bag, pack, bottle, kit, tank. A custom or retired unit such as case stays selectable so save does not lose it. The Pack note input is gone. An existing note shows read-only as Old note under the box fields, and save keeps the stored pack_note. Crew screens already did not show pack notes. Supervisor and admin screens still can.
- Files: Supplies, `src/lib/units.js`, tests, notes.
- Checks run and results: `npm run lint` passed. `npm test` 519 passed. `npm run build` passed.
- Not checked: signed-in preview clicking. No demo login in this environment.
- Database change needed: none.
- Next step: owner reviews the pull request. Do not merge until he says yes.

**[Grok] Jan 2, 2027, pack singles migration on live**
- What changed and why: With the owner's yes, `supabase/migrations/20270102000100_v2_pack_singles_convert.sql` was applied to the demo database at about 3:28 AM ET and to the LIVE database at about 3:46 AM ET. The live apply is recorded in the live migration history. Counts, PAR, items, and people were checked unchanged.
- Files: notes only. The applied migration file was left unchanged.
- Checks run and results: counts, PAR, items, and people matched before and after the live apply.
- Not checked: signed-in clicking after the live apply.
- Database change needed: none. The migration is already on demo and live.
- Next step: owner reviews pull request https://github.com/mathisquesada523-arch/Station-Restock-Log-v1/pull/12. Do not merge until he says yes.

**[Grok] Jan 2, 2027, leftover piece PAR and conversion fetch, branch `grok/pack-singles-convert`**
- What changed and why: A packed PAR that is not a whole box, such as 150 pieces, now shows "1 box + 50 pieces" in the editor and saving 1 box counts as a change. Supplies loads the all-locations stock example only after Pieces in one box is entered on an item that has no pack fields yet.
- Files: `src/lib/par.js`, PAR page, Supplies, tests, notes.
- Checks run and results: `npm run lint` passed. `npm test` 516 passed. `npm run build` passed.
- Not checked: signed-in preview clicking. No demo login in this environment.
- Database change needed: none. Front end only. `20270102000100` is applied to demo and live.
- Next step: owner reviews pull request https://github.com/mathisquesada523-arch/Station-Restock-Log-v1/pull/12. Do not merge until he says yes.

**[Grok] Jan 2, 2027, packed PAR and stock labels, branch `grok/pack-singles-convert`**
- What changed and why: After singles conversion, the PAR page showed stored pieces as boxes (Freehold All stations 200 / Freehold target 200 boxes while stock showed 2 boxes). PAR load, edit, save, templates, formula defaults, and Use boxes now stay in station units. The conversion prompt uses the location with the most on-hand. The PAR table updates after save. Freehold stock uses the same pieces labels as stations.
- Files: PAR page, par helpers, Supplies conversion example, StockView, StationDetail, MyStock, tests, notes.
- Checks run and results: `npm run lint` passed. `npm test` 514 passed. `npm run build` passed.
- Not checked: signed-in preview clicking. No demo login in this environment.
- Database change needed: none in this change. `20270102000100_v2_pack_singles_convert.sql` is applied to demo and live. Leave that file unchanged.
- Next step: owner reviews pull request https://github.com/mathisquesada523-arch/Station-Restock-Log-v1/pull/12. Do not merge until he says yes.

**[Grok] Jan 2, 2027, PR #12 review fixes, branch `grok/pack-singles-convert`**
- What changed and why: Independent review of `9c480d7` found six bugs. Pack selects now fall back to units_per_box/pieces_per_unit when case_size is missing. Receive sends qty unless a pieces-per-box override cannot be stored as whole station units. Supplies falls back to the old save path when the new packed-save function is missing, and refuses singles conversion until the new migration is applied. Singles conversion backfills pack_size_at_event so old restocks read as pieces. The singles flag is rejected when clearing pack fields or when the item is already packed. Each-by-case delivery text says each/case and includes loose. Receive validates pieces per box and adds pending stock as whole pieces.
- Files: hooks, Supplies, Receive, delivery text, migration `20270102000100` (later applied to demo and live), tests.
- Checks run and results: `npm run lint` passed. `npm test` 509 passed. `npm run build` passed.
- Not checked: signed-in preview clicking. No demo login in this environment.
- Database change needed: `supabase/migrations/20270102000100_v2_pack_singles_convert.sql` is applied to demo and live. Applied migration `20270101000300` was not edited.
- Next step: owner reviews pull request https://github.com/mathisquesada523-arch/Station-Restock-Log-v1/pull/12. Do not merge until he says yes.

**[Grok] Jan 2, 2027, pack singles conversion, branch `grok/pack-singles-convert`**
- What changed and why: Some bulk items already store single pieces while labeled each or box. Adding a pack size must not multiply those counts. The Supplies form asks whether current counts are pieces or boxes. Pack settings are Stations count in, Pieces in one box, and Usually comes in a case of. Unit and pack fields save in one database call. Receive prefills the case size, and Each items use cases times per case plus loose. A different pieces-per-box stores exact pieces.
- Files: `supabase/migrations/20270102000100_v2_pack_singles_convert.sql`, Supplies, Receive, invoice paste, tests, notes.
- Checks run and results: `npm run lint` passed. `npm test` 502 passed. `npm run build` passed.
- Not checked: signed-in preview clicking.
- Database change needed: `supabase/migrations/20270102000100_v2_pack_singles_convert.sql` is applied to demo and live. Applied migration `20270101000300` was not edited.
- Next step: owner reviews the pull request. Do not merge until he says yes.

**[Grok] Jan 1, 2027, pack pieces migration on live**
- What changed and why: With the owner's yes, `supabase/migrations/20270101000300_v2_pack_pieces.sql` was applied to the demo database at about 5:40 PM ET and to the LIVE database at about 7:52 PM ET. The live apply is recorded in the live migration history. Counts, PAR, items, and people were checked unchanged before and after.
- Files: notes only. The applied migration file was left unchanged.
- Checks run and results: counts, PAR, items, and people matched before and after the live apply.
- Not checked: signed-in clicking after the live apply.
- Database change needed: none. The migration is already on demo and live.
- Next step: owner reviews pull request https://github.com/mathisquesada523-arch/Station-Restock-Log-v1/pull/11. Do not merge until he says yes.

**[Grok] Jan 2, 2027, portrait blank count and bolder categories, branch `grok/print-portrait-categories`, pull request https://github.com/mathisquesada523-arch/Station-Restock-Log-v1/pull/11**
- What changed and why: Station 35's Blank for count sheet was reported to print only landscape, even after the print dialog was set to portrait. Other stations printed portrait. The same print component and CSS are used for every station. Seed data has the same station-name shape (`Station 35`) and no Station 35-only template. Chrome printed Station 31 and Station 35 fixtures as portrait letter, 2 pages. A long unbroken supply name overflowed its cell under the old `white-space: nowrap` rule, but the table itself stayed within the page and the PDF stayed portrait. Landscape from Station 35 was not reproduced in code. Best guess: the Station 35 printer or a saved print preference, possibly helped by nowrap overflow. Print CSS now forces 8.5in by 11in portrait on the default page, the blank-count page, and the rig-check page. The blank-count portal also uses that named page. Long names wrap, tables stay within the page, and fill-in fields no longer keep a wide minimum. Category titles on Blank for count and the other grouped printouts are bold 12.5pt with a light band and a thin rule. The 2-column blank sheet still fits 140 supplies on 2 pages.
- Files: `src/components/print.css`, `src/index.css`, `src/components/PrintReport.jsx`, `tests/layout/blank-count-print.html`, `tests/layout/measure-blank-count-print.mjs`, `tests/unit/blank-count-print.test.js`, `eslint.config.js`, `AGENTS.md`, `GROK-HANDOFF.md`.
- Checks run and results: `npm run lint` passed. `npm test` 460 passed. `npm run build` passed. Chrome print fixture: Station 31 with 76 supplies and Station 35 with 140 supplies and a long name both printed portrait 612x792, 2 pages, no overflowing cells, category titles 12.5pt bold.
- Not checked: a physical printer, including the Station 35 printer. Signed-in clicking on a preview (no demo login here). Live catalog names, which may be longer than the seed list. Live database untouched.
- Database change needed: none.
- Next step: owner reviews the pull request into `rebuild-v2`. Do not merge until he says yes. If Station 35 still prints landscape after this, check that printer's own portrait/landscape default.

**[Grok] Jan 1, 2027, packed delivery labels, branch `grok/station-box-units`**
- What changed and why: Station and Needs totals count packed shortages in boxes, not pieces. Load lists and restock round up to whole boxes. Stock labels say pieces, including "just under 1 box". Crew submit and receipt name pieces or boxes. Receive shows units per box and pieces per unit.
- Files: `src/lib/pack.js`, Needs, Restock, Stations, StationDetail, Receive, UsageLog, count print, tests, notes.
- Checks run and results: `npm run lint` passed. `npm test` 493 passed. `npm run build` passed.
- Not checked: signed-in preview clicking.
- Database change needed: none. Migration `20270101000300_v2_pack_pieces.sql` is applied to demo (about 5:40 PM ET) and to live (about 7:52 PM ET, owner's yes). The file was left unchanged.
- Next step: owner reviews the pull request. Do not merge until he says yes.

**[Grok] Jan 1, 2027, station box units and piece logging, branch `grok/station-box-units`**
- What changed and why: Staff screens show the counted unit next to quantities. Freehold Use boxes, Receive Boxes, and invoice paste land in that unit. Station PARs are typed in boxes/rolls; Use boxes stays on Freehold. Option B stores packed bulk stock as whole pieces so crews can log singles and station screens can show "1 box + 40". Pack fields stay off crew screens. Items with empty pack fields behave as today.
- Files: unit display and calculators, `src/lib/pack.js`, Supplies pack fields, crew piece/box toggle, `supabase/migrations/20270101000300_v2_pack_pieces.sql`, tests, notes.
- Checks run and results: `npm run lint` passed. `npm test` 471 passed. `npm run build` passed. Fixture screenshots at 390 and 1280. PGlite applied every migration including the new one.
- Not checked: signed-in clicking on a preview (no demo login). Docker was not available. Live database untouched.
- Database change needed: `supabase/migrations/20270101000300_v2_pack_pieces.sql` is applied to the demo database (about 5:40 PM ET, Jan 1, 2027) and to live (about 7:52 PM ET, owner's yes, recorded in the live migration history). Counts, PAR, items, and people were unchanged before and after. Leave that file unchanged.
- Next step: owner reviews the pull request into `rebuild-v2`. Do not merge until he says yes.

**[Grok] Jan 1, 2027, blank count printout and print audit, branch `grok/blank-count-print`, pull request https://github.com/mathisquesada523-arch/Station-Restock-Log-v1/pull/9**
- What changed and why: Station print had Latest counts, Below PAR, and Restock needed. Crews who count on paper had no blank sheet. Blank for count lists every supply at the station, grouped like the count page, with PAR and an empty count line. Date, Counted by and Time are blank fill-in fields. Pack size is left off. The sheet prints in two columns so 76 and 140 supplies both fit on 2 US Letter pages, with Notes on the last page. Within each category the left column is the first half of the list and the right column is the second half, so a counter can read straight down. A 5-line Notes box pushed the 140-supply sheet to 3 pages, so the Notes box stayed at 3 lines. After that, every other printout was checked. Supplies catalog and the rig full checklist were loose, so they now use the same compact print style. Latest counts, Below PAR, Restock needed, People, PAR, Needs, Oxygen, Activity, Counts, VPM, rig shift summary, and EOM were already clean and were left as they were. FTO reports and the FTO station report have no print view.
- Files: `src/lib/countPrint.js`, `src/components/PrintReport.jsx`, `src/components/print.css`, `tests/unit/countPrint.test.js`, `AGENTS.md`, `GROK-HANDOFF.md`.
- Checks run and results: `npm run lint` passed. `npm test` 456 passed. `npm run build` passed. Fixture pages before → after: Blank for count 76 supplies 4 → 2, 140 supplies 6 → 2; Supplies catalog 3 → 2; rig full checklist 4 → 1. Other audited printouts kept the same page counts. After the down-column change, 76 and 140 still print on 2 pages. After merging `rebuild-v2` (PR #8 layout fixes), lint passed, 458 tests passed, build passed, and the same fixture page counts held. Blank for count 140 still reads down each category.
- Not checked: signed-in clicking on a preview (no demo login here). A physical printer. Live database untouched. Printouts were rendered from fixture HTML that uses the same print CSS, not from a signed-in app session.
- Database change needed: none.
- Next step: owner reviews the pull request into `rebuild-v2`. Do not merge until he says yes.

**[Grok] Jan 1, 2027, header name and avatar, branch `grok/layout-fixes`, pull request https://github.com/mathisquesada523-arch/Station-Restock-Log-v1/pull/8**
- What changed and why: At 800px the signed-in name could sit on top of the initials circle. The avatar now keeps its size, and a long name shortens with an ellipsis in the leftover space.
- Files: `src/index.css`, `tests/layout/activity-layout.html`, `tests/layout/measure-activity-layout.mjs`, `tests/unit/activity-layout.test.js`, `AGENTS.md`, `GROK-HANDOFF.md`.
- Checks run and results: `npm run lint` passed. `npm test` 456 passed. `npm run build` passed. Fixture at 390, 768, 800, 950 and 1280px: name does not cover the avatar. Phone header stayed 101px. 800 and 768 still wrap the last tabs onto a second row.
- Not checked: signed-in clicking on the new preview (no demo login here).
- Database change needed: none.
- Next step: owner reviews the pull request into `rebuild-v2`. Do not merge until he says yes.

**[Grok] Jan 1, 2027, layout follow-up, branch `grok/layout-fixes`, pull request https://github.com/mathisquesada523-arch/Station-Restock-Log-v1/pull/8**
- What changed and why: The orange test banner and the app header now stick together, so the banner no longer covers the name or icons while scrolling. The banner does not take clicks meant for the page. On a phone the menu is one sideways row with a fade at the edge, so the header stays short and every tab can still be reached. The Activity more button stays put when opened, and Delete for good sits under it without covering Reverse.
- Files: `src/components/AppShell.jsx`, `src/index.css`, `tests/layout/activity-layout.html`, `tests/layout/measure-activity-layout.mjs`, `AGENTS.md`, `GROK-HANDOFF.md`.
- Checks run and results: `npm run lint` passed. `npm test` 456 passed. `npm run build` passed. Layout fixture: phone header 101px (was 149px on the fixture; the signed-in preview had been about 195px). Banner stacks above the header after scroll. 800 / 950 / 1280 still show every tab.
- Not checked: signed-in clicking on the new preview (no demo login here). Live database untouched.
- Database change needed: none.
- Next step: owner reviews the pull request into `rebuild-v2`. Do not merge until he says yes.

**[Grok] Jan 1, 2027, layout fixes, branch `grok/layout-fixes`, pull request https://github.com/mathisquesada523-arch/Station-Restock-Log-v1/pull/8**
- What changed and why: EOM stays in the top menu on Log supplies. Tabs wrap so People and Supplies stay reachable from 768px to 1280px. Phone bottle rows stack without splitting words. The phone header is solid and shorter. Bottle station dropdowns stack on a narrow screen. Opened Activity groups keep inner lines readable, and Delete for good stays in its row. Deleted or reversed rows leave the list immediately. `my_profile` is not called without a session token. MOG History follows the URL and shows loading instead of the old list.
- Files: `src/components/AppShell.jsx`, `src/pages/emt/UsageLog.jsx`, `src/index.css`, `src/pages/supervisor/OxygenBottles.jsx`, `src/pages/supervisor/BottleMove.jsx`, `src/pages/supervisor/Review.jsx`, `src/pages/supervisor/MogFill.jsx`, `src/auth/AuthProvider.jsx`, `src/auth/session.js`, `src/lib/activity.js`, `src/lib/hooks.js`, layout and unit tests, `AGENTS.md`, `GROK-HANDOFF.md`.
- Checks run and results: `npm run lint` passed. `npm test` 456 passed. `npm run build` passed. Layout fixture at 390, 800, 950 and 1280px: all menu items visible, Aluminum intact, inner Activity name 152px, Delete for good in its row.
- Not checked: signed-in clicking on a preview (no demo login here). Live database untouched. A physical phone.
- Database change needed: none. `my_profile` is granted to signed-in users only. If a 401 still appears with a real session, that would be a database grant, not a front-end call.
- Next step: owner reviews the pull request into `rebuild-v2`. Do not merge until he says yes.

**[Grok] Jan 1, 2027, Counts row layout, branch `grok/counts-layout`, pull request https://github.com/mathisquesada523-arch/Station-Restock-Log-v1/pull/7**
- What changed and why: On desktop Counts, the station name was squeezed into about 28px ('Stati / 31'). Activity rows use a 3-column grid for the type icon, but Counts rows have no icon, so the text landed in that first column. Counts now use two columns: text takes the leftover width, Undo count and ⋯ stay on the right. Activity rows still use the icon column. Delete for good stays clickable.
- Files: `src/index.css`, `tests/layout/activity-layout.html`, `tests/layout/measure-activity-layout.mjs`, `tests/unit/activity-layout.test.js`, `eslint.config.js`, `AGENTS.md`, `GROK-HANDOFF.md`.
- Checks run and results: `npm run lint` passed. `npm test` 454 passed. `npm run build` passed. At 950px, Counts admin text column went from 28px to 739px of a 913px row; Station 31 is no longer clipped. The layout test now finds Chrome on Windows as well as Linux and macOS, and skips with a clear message if no browser is installed.
- Not checked: signed-in clicking on a preview (no demo login here). Live database untouched. The Windows Chrome lookup was checked from the path list, not on a Windows PC in this run.
- Database change needed: none.
- Next step: owner reviews the pull request into `rebuild-v2`. Do not merge until he says yes.

**[Grok] Jan 1, 2027, Activity page cleanup, branch `grok/activity-cleanup`, pull request https://github.com/mathisquesada523-arch/Station-Restock-Log-v1/pull/6**
- What changed and why: Supervisors found Activity confusing. History was not older activity, Reverse hid the row, Delete for good appeared on every line, oxygen moves looked like restocks, and the phone header used half the screen. The page now has Activity and Counts, type chips, Show reversed, folded entries of 2+ lines, clear labels, one Delete for good per entry in a menu, and compact rows. Old hide-on-this-device keys are cleared so those rows are not stuck hidden. MOG History can open from `/oxygen/mog?tab=history`. Follow-up after local testing: reversed rows no longer fade the whole line, so Delete for good stays clickable; phone chips wrap; admin ⋯ sits with the row without making it taller; phone dates drop the weekday; Print uses the same cleaned Added note as the screen. Second follow-up: phone item names break only between words, and admin rows no longer reserve a right column for ⋯, so names match supervisor width.
- Files: `src/pages/supervisor/Review.jsx`, `src/lib/activity.js`, `src/lib/time.js`, `src/pages/supervisor/MogFill.jsx`, `src/index.css`, `tests/unit/activity.test.js`, `tests/unit/time.test.js`, `AGENTS.md`, `GROK-HANDOFF.md`.
- Checks run and results: `npm run lint` passed. `npm test` 452 passed. `npm run build` passed. Fixture at 390px: admin and supervisor '(D) Portable Tank' names are both 137px wide and stay on one line; Delete for good on a reversed grouped row is still the top click target.
- Not checked: signed-in clicking on a preview (no demo login here). Reverse, Delete for good, Undo count, and Print were not clicked against a live or demo database. Live, demo and Docker databases untouched. Netlify and Supabase settings untouched.
- Database change needed: none.
- Next step: owner reviews the pull request into `rebuild-v2`. Do not merge until he says yes.

**[Grok] Jan 1, 2027, tab title Stay at Par, branch `grok/tab-title`**
- What changed and why: The browser tab and the install name still said Restock. They now say Stay at Par, matching the name already on the sign-in page and top bar. The app has no per-page titles, so none were added. The hidden feedback page title was updated the same way. The admin demo build still rewrites the tab title to Stay at Par | Admin Demo.
- Files: `index.html`, `public/manifest.webmanifest`, `public/feedback-form.html`, `scripts/build-admin-demo.ps1`, `AGENTS.md`, `GROK-HANDOFF.md`.
- Checks run and results: `npm ci` ok. `npm run lint` passed. `npm test` 441 passed. `npm run build` passed. Local preview: `/` title Stay at Par, feedback page title Stay at Par feedback, manifest name and short_name Stay at Par. Sign-in page heading unchanged.
- Not checked: signed-in clicking (no demo login here). Live, demo and Docker databases untouched. Netlify and Supabase settings untouched.
- Database change needed: none.
- Next step: owner reviews the pull request into `rebuild-v2`. Do not merge until he says yes.

**[Grok] Jan 1, 2027, bottle move undo and Add bottles size, branch `grok/bottle-undo-add-size`**
- What changed and why: Demo test of Delete for good on an oxygen move. D0001 was not seen, marked full at Station 22, then moved to Station 31. Deleting the move put it back to full at Station 22 and left the mark. That is the right restore: the move replaced "full at Station 22", so that is the state to return to. Marks have no batch and do not write Activity lines, so they cannot be deleted for good from Activity. Add bottles opened on size E, and typing D0999 saved as "Not added" until the size was switched to D. The dialog now takes D, M or E from a typed letter, still uses the chosen size for bare digits, and still stores E as E plus 4 digits.
- Files: `src/lib/bottles.js`, `src/pages/supervisor/OxygenBottles.jsx`, `tests/unit/bottles.test.js`, `tests/db/admin-delete.test.js`, `tests/db/e-bottles.test.js`, `AGENTS.md`, `GROK-HANDOFF.md`.
- Checks run and results: `npm ci` ok. `npm run lint` passed. `npm test` 441 passed. `npm run build` passed.
- Not checked: signed-in clicking on a preview or the TEST COPY (no demo login here). Live, demo and Docker databases untouched.
- Database change needed: none.
- Next step: owner reviews the pull request into `rebuild-v2`. Do not merge until he says yes.

**[Grok] Dec 31, 2026 ~10:35 PM ET, live database updated, branch `grok/mog`**
- What changed and why: With the owner's yes ("Yes, push it live"), the 4 MOG migrations were applied to the LIVE database (restock-v2) on Dec 31, 2026, in order: `20261231000100_v2_mog_fill`, `20261231000200_v2_e_bottles_mog`, `20270101000100_v2_e_tank_setup`, `20270101000200_v2_mog_fill_delete`. They only add things. A backup of live was saved first, outside the repo. History rows for the 4 were added by hand, as earlier live releases did.
- Files: notes only (`AGENTS.md`, `GROK-HANDOFF.md`). No migration file was edited.
- Checks run and results: read-only after the change: `oxygen_bottle_fills` exists (0 rows, RLS on), the MOG, add/rename bottle and delete functions exist, signed-out users cannot run them. Counts before and after: items 175, oxygen bottles 379, bottle moves 0, stock events 1430, batches 84, people 182, locations 12, PAR rows 1119; bottle and item fingerprints identical. On the PC, the local combined branch (fixes + MOG): lint passed, 438 tests passed, build passed.
- Not checked: signed-in use of the new screens on live (they are not deployed until the pull requests are merged).
- Database change needed: none. The 4 MOG migrations are APPLIED to live on Dec 31, 2026.
- Next step: owner merges the pull request for `grok/rig-people-vpm-fixes`, then the one for `grok/mog`, into `rebuild-v2`. `grok/mog` now already includes `grok/rig-people-vpm-fixes` (both notes kept), so merging the fixes PR first and then the MOG PR has no conflict.

**[Grok] Dec 31, 2026 ~10:30 PM ET, owner yes: ADMIN DEMO PUBLISHED from a local combine of rebuild-v2 568b00d + grok/rig-people-vpm-fixes (bab6a97) + grok/mog (15ae2ec). Netlify deploy 6b371adf9a18a69e836529a5. Applied to the DEMO database (zcvemhmzupaizenvkmlm) only: migrations 20261231000100_v2_mog_fill, 20261231000200_v2_e_bottles_mog, 20270101000100_v2_e_tank_setup, 20270101000200_v2_mog_fill_delete, plus the reset script update above. Also applied on the owner's Docker TEST COPY. LIVE (restock-v2) untouched: none of these migrations are on live. Before merging grok/mog into rebuild-v2, apply the 4 migrations to live in order, with the owner's yes. Lint clean, 438 tests passed on the combined code on the owner's PC.**
- What changed and why: Record of the owner's demo publish. The keep-setup reset now deletes `oxygen_bottle_fills` before bottle moves, so Reset Demo still works after a MOG fill. That reset change was already applied to the demo database with the owner's yes.
- Files: `scripts/admin-demo-reset-keep-setup.sql`, `scripts/admin-demo-reset-test.sql`, `AGENTS.md`, `GROK-HANDOFF.md`.
- Checks run and results: `npm run lint` passed. `npm test` 435 passed on this branch.
- Not checked: running the demo reset script here. Live untouched.
- Database change needed: none in this commit. The 4 MOG migrations are already on the demo and Docker TEST COPY, not on live.
- Next step: owner decides whether to apply the 4 migrations to live, in order, before any merge of `grok/mog`.

**[Grok] Jan 1, 2027, delete a MOG fill, branch `grok/mog`, no pull request**
- What changed and why: Activity Delete for good failed on a MOG refill because the fill row still pointed at the batch. The new migration recreates `admin_delete_entry` and removes those fill rows first. Reverse does not delete the batch, so undo did not need the same change. Load more with an empty search and fewer than a page of fills was already fixed in `d7a06ae`; the unit test still covers 7 fills.
- Files: `supabase/migrations/20270101000200_v2_mog_fill_delete.sql`, `tests/db/mog-delete.test.js`, `DATA-MODEL.md`, `GROK-HANDOFF.md`.
- Checks run and results: `npm ci` ok. `npm run lint` passed. `npm test` 435 passed. `npm run build` passed.
- Not checked: clicking Delete for good on Docker 5175. Live and demo untouched. Earlier migrations were not edited.
- Database change needed: new migration `20270101000200_v2_mog_fill_delete.sql` NOT APPLIED. Apply to the owner's TEST COPY (Docker 5175) first with his yes.
- Next step: owner reviews. After a yes, apply only `20270101000200` on Docker 5175, then delete one test MOG fill from Activity.

**[Grok] Jan 1, 2027, phone polish, branch `grok/mog`, no pull request**
- What changed and why: MOG History showed Load more with only a few fills because the unused extra page started as not done. It now waits for the first page. MOG size buttons say D, M and E so the label is not cut off. Sheets start below the TEST COPY banner. On a phone the last odd Oxygen button spans both columns.
- Files: `src/lib/mog.js`, `src/pages/supervisor/MogFill.jsx`, `src/index.css`, `tests/unit/mog.test.js`, `GROK-HANDOFF.md`.
- Checks run and results: `npm ci` ok. `npm run lint` passed. `npm test` 434 passed. `npm run build` passed.
- Not checked: a fresh 390px phone pass. Live and demo untouched.
- Database change needed: none.
- Next step: owner reviews `grok/mog`. No new migration.

**[Grok] Jan 1, 2027, E tank setup, Oxygen phone layout, MOG Load more, branch `grok/mog`, no pull request**
- What changed and why: Admins can mark Supplies items as D/M/E tanks and link the empty twin, so E tanks can work like D and M once set up. Crews only see E bottle fields when an E full tank is on the crew list. MOG History Load more only shows when another fill exists. Oxygen actions, including Add bottles, are buttons; on a phone they sit in a 2-column grid. Add bottles opens in a sheet. Edit number is full width on a phone.
- Files: `supabase/migrations/20270101000100_v2_e_tank_setup.sql`, `src/pages/admin/Supplies.jsx`, `src/pages/emt/UsageLog.jsx`, `src/pages/supervisor/OxygenBottles.jsx`, `src/pages/supervisor/MogFill.jsx`, `src/lib/mog.js`, `src/index.css`, `tests/db/e-bottles.test.js`, `tests/unit/mog.test.js`, `DATA-MODEL.md`, `GROK-HANDOFF.md`.
- Checks run and results: `npm ci` ok. `npm run lint` passed. `npm test` 434 passed. `npm run build` passed.
- Not checked: clicking through on Docker 5175. Live and demo untouched. Earlier MOG migrations were not edited.
- Database change needed: new migration `20270101000100_v2_e_tank_setup.sql` NOT APPLIED. Apply to the owner's TEST COPY (Docker 5175) first with his yes. Do not re-apply `20261231000100` or `20261231000200`.
- Next step: owner reviews. After a yes, apply only `20270101000100` on Docker 5175. E bottles are still not added until he adds them. People non-70 badges were left alone.

**[Grok] Dec 31, 2026, E bottles, MOG sizes and multi-fill, branch `grok/mog`, no pull request**
- What changed and why: E bottles now work next to D and M. Number format is E + 4 digits (E0012). Width lives in `BOTTLE_WIDTH` and `_bottle_number` so it can become 3 later; the owner is not sure yet. Admins can Add bottles (list or range) and Edit number. MOG fills D, M and E, with an optional Fill several mode saved in one transaction. If there is no E tank item, moves and fills still work and skip the count line.
- Files: `src/lib/bottles.js`, `src/lib/mog.js`, `src/pages/supervisor/OxygenBottles.jsx`, `src/pages/supervisor/BottleMove.jsx`, `src/pages/supervisor/MogFill.jsx`, `src/pages/emt/UsageLog.jsx`, `supabase/migrations/20261231000200_v2_e_bottles_mog.sql`, `tests/db/e-bottles.test.js`, `tests/db/mog-fill.test.js`, `tests/unit/bottles.test.js`, `tests/unit/mog.test.js`, `tests/unit/oxygen.test.js`, `DATA-MODEL.md`, `RLS-MATRIX.md`, `GROK-HANDOFF.md`.
- Checks run and results: `npm ci` ok. `npm run lint` passed. `npm test` 431 passed. `npm run build` passed.
- Not checked: clicking through on Docker 5175. Live and demo untouched. `20261231000100` was not edited.
- Database change needed: new migration `20261231000200_v2_e_bottles_mog.sql` NOT APPLIED. Apply to the owner's TEST COPY (Docker 5175) first with his yes. Do not re-apply `20261231000100`.
- Next step: owner reviews. After a yes, apply only `20261231000200` on Docker 5175, add a few E bottles, try MOG D/M/E and Fill several. To count E tanks, add E full/empty items and set `tank_size` / `empty_of` (Supplies does not set those two columns yet).

**[Grok] Dec 31, 2026, MOG refill, branch `grok/mog`, no pull request**
- What changed and why: The agency has a Mobile Oxygen Generator to refill D bottles in-house. Supervisors and admins get a MOG button on Oxygen, a Refill form (one bottle, start/end PSI, station defaulting to 31), and a History list. Vendor swap stays. Expired hydro blocks the fill. Ending PSI below 1800 warns and still saves. E sizes are not added: they need a numbering format first. M can be turned on later with `MOG_SIZES`.
- Files: `src/pages/supervisor/MogFill.jsx`, `src/lib/mog.js`, `src/pages/supervisor/OxygenBottles.jsx`, `src/App.jsx`, `src/index.css`, `supabase/migrations/20261231000100_v2_mog_fill.sql`, `tests/db/mog-fill.test.js`, `tests/unit/mog.test.js`, `DATA-MODEL.md`, `RLS-MATRIX.md`, `GROK-HANDOFF.md`.
- Checks run and results: `npm ci` ok. `npm run lint` passed. `npm test` 426 passed. `npm run build` passed.
- Not checked: clicking through on Docker 5175 or a preview (migration not applied; no pull request). Live and demo databases untouched.
- Database change needed: new migration `20261231000100_v2_mog_fill.sql` NOT APPLIED. Apply to the owner's TEST COPY (Docker 5175) first with his yes.
- Next step: owner reviews `grok/mog`. Do not merge or apply the migration until he says yes. After a yes, apply on Docker 5175, then try one D fill, History, and that Needs/PAR still look right.

**[Grok] Dec 31, 2026, rig check draft notice, People badge edit, VPM phone wrap, branch `grok/rig-people-vpm-fixes`, no pull request**
- What changed and why: (1) A restored unfinished rig check now says so at the top, with Start over after an in-page confirm, so a half-filled check is not silently reused. (2) People only checks the 70xxx badge format when adding someone or changing the badge, so other fields can be edited. The screen no longer blocks that save; the database function `admin_save_roster_person` still rejects an existing badge that is not five digits starting with 70, even when the badge is unchanged. That server rule was left alone. (3) VPM mileage and hours stay with mi / h on a phone, including the other VPM lines that show the same pair.
- Files: `src/pages/rig/RigCheck.jsx`, `src/pages/rig/rig.css`, `src/lib/rigcheck.js`, `src/pages/admin/People.jsx`, `src/lib/roster.js`, `src/pages/supervisor/Vpm.jsx`, `src/pages/supervisor/vpm.css`, `src/lib/vpm.js`, `tests/unit/rigcheck.test.js`, `tests/unit/roster.test.js`, `tests/unit/vpm.test.js`, `GROK-HANDOFF.md`.
- Checks run and results: `npm ci` ok (169 packages). `npm run lint` ok. `npm test` 57 files, 419 tests passed. `npm run build` ok. A throwaway in-memory database save of an existing odd badge with only the home station changed still failed with "Enter a five-digit badge beginning with 70." A 390px mock of the VPM card kept "— h" together; before the change, "h" sat alone on the next line.
- Not checked: signed-in clicking on the TEST COPY or a pull request preview (no preview without a pull request; Grok has no demo login). Physical phone. Live or demo data.
- Database change needed (new migration file, NOT APPLIED), or none: none. A later database change would be needed before People can save other fields for an existing odd badge.
- Next step: owner tries it on the TEST COPY, then decides on a pull request.

**[Claude] Dec 31, 2026, start here (written for Grok)**
- **The app:** Stay at Par, for an EMS agency. EMTs do rig checks, log supplies used and do the end of month check (EOM). FTOs also send station counts. Supervisors see what each station needs, restock it, and track oxygen bottles and vehicles (VPM). Admins also manage people, supplies and PAR (the target stock level).
- **Built with:** React and Vite in `src/`, a Supabase database in `supabase/migrations/`, sign-in in `supabase/functions/staff-login/`, tests in `tests/`. Netlify publishes `rebuild-v2` to https://app.stayatpar.com. `main` is the old app; leave it alone.
- **Where the rules live:** the database functions decide who can do what. The screens only hide buttons.
- **State:** live and in early use, nothing half-built. The owner is collecting feedback from the admin demo, https://stayatpar-admin-demo.netlify.app.
- **Owner's habits:** plain English, short answers, simple uncluttered screens that work on a phone. A fix on one page means the same fix everywhere it applies. Never change real counts, PAR values or people while testing.
- **Code habits:** ask "are you sure?" with `askConfirm` / `askText` from `src/lib/ask.js`, never the browser's own pop-ups. Show unit names with `unitName()` from `src/lib/unitNames.js`.
- **Next step:** read `AGENTS.md` (Next step, Team workflow, and the answers section after it), tell the owner what you understood, and wait for a task.
