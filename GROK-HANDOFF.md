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

**[Claude] Dec 31, 2026, start here (written for Grok)**
- **The app:** Stay at Par, for an EMS agency. EMTs do rig checks, log supplies used and do the end of month check (EOM). FTOs also send station counts. Supervisors see what each station needs, restock it, and track oxygen bottles and vehicles (VPM). Admins also manage people, supplies and PAR (the target stock level).
- **Built with:** React and Vite in `src/`, a Supabase database in `supabase/migrations/`, sign-in in `supabase/functions/staff-login/`, tests in `tests/`. Netlify publishes `rebuild-v2` to https://app.stayatpar.com. `main` is the old app; leave it alone.
- **Where the rules live:** the database functions decide who can do what. The screens only hide buttons.
- **State:** live and in early use, nothing half-built. The owner is collecting feedback from the admin demo, https://stayatpar-admin-demo.netlify.app.
- **Owner's habits:** plain English, short answers, simple uncluttered screens that work on a phone. A fix on one page means the same fix everywhere it applies. Never change real counts, PAR values or people while testing.
- **Code habits:** ask "are you sure?" with `askConfirm` / `askText` from `src/lib/ask.js`, never the browser's own pop-ups. Show unit names with `unitName()` from `src/lib/unitNames.js`.
- **Next step:** read `AGENTS.md` (Next step, Team workflow, and the answers section after it), tell the owner what you understood, and wait for a task.
