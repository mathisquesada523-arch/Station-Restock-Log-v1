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
