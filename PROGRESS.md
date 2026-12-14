# Restock v2: Progress

Last updated: Dec 14, 2026. Branch: `rebuild-v2`. The legacy app is tagged `legacy-v1`, and `main` still runs the live legacy site.

## Status: Gate 1 APPROVED. Slices A, B, C built; live DB fully migrated and verified; Edge Function deployed. `rebuild-v2` pushed; Netlify branch deploy on: https://rebuild-v2--stationrestocklogv1.netlify.app/

See **Next step** in `AGENTS.md` for the exact plan. To test: `npm.cmd test` (DB + unit), `npm.cmd run lint`, `npm.cmd run build`. To run v2 locally: copy `.env.example` to `.env.local`, fill in the v2 URL and publishable key, then `npm.cmd run dev`.

## Gate 1 record

**Done:**
- **Step 0 (read-only):**
  - inspected the repo and the live Supabase tables
  - exported all legacy tables to `C:\Users\mathi\Projects\_recovery\restock\legacy-backup-2026-12-14\` (JSON and CSV per table, plus the crew catalog from the code)
  - nothing in the old project was altered
- **Step 1:**
  - committed the pending `AGENTS.md` setup line on `main`
  - tagged `legacy-v1` (local tag, not pushed)
  - created the branch `rebuild-v2` (local, not pushed)
- **Step 2:** wrote `SPEC.md`, `DATA-MODEL.md`, `RLS-MATRIX.md`, `TEST-PLAN.md`, `OPEN-QUESTIONS.md` and `BACKLOG.md`, and updated `AGENTS.md`.

**Waiting on the owner (the Gate 1 decisions):**
1. Approve the spec, the data model and the access matrix, or mark changes.
2. **Yes / no:** create the new Supabase project `restock-v2` (free plan) (OQ-9).
3. **Yes / no:** install the npm packages listed in OQ-12.
4. **Yes / no:** push `rebuild-v2` to GitHub and turn on Netlify branch deploys with 2 env vars (OQ-9). This doesn't touch production.
5. **Decide:** Supabase Pro at $25/month, or free plus a keep-alive (OQ-10).
6. **Answer when you can, since defaults are in place:** the mains (OQ-2), ambulance counts (OQ-3), PAR numbers (OQ-7), and whether stations 13, 24 and 33 are real (OQ-5).

**Next step after approval:** build Slices A, B and C in order, committing after each one, then stop at Gate 2.

## Legacy data snapshot (Dec 14, 2026)

| Table | Rows | Notes |
|---|---|---|
| `inventory_items` | 140 | 10 categories with pack sizes. No PAR set on any item. |
| `current_inventory_counts` | 140 | Bulk counts per item |
| `inventory_counts` | 28 | |
| `supply_logs` | 17 | Crew usage. Badge-like IDs, so it's personal data. Not imported into v2. |
| `inventory_movements` | 0 | |

## How to run (legacy, today)

Double-click `start.bat`, or run `npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort`. The v2 run and test commands get added here in Slice A.

## How to verify (Gate 1)

There's no code yet. Read `SPEC.md`, then `RLS-MATRIX.md` (the "who can do what" grid is on one page), then `OPEN-QUESTIONS.md`.
