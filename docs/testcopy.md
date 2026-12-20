# Local test copy (safe testing, never touches live)

A full copy of the app on this PC: local Supabase in Docker (database, sign-in, `pin-login`)
plus the app in test mode. Live (`restock-v2`) is never written. Every page shows an orange
"TEST COPY" banner.

## Start (Claude or Codex)
1. Docker Desktop open ("Engine running").
2. `npx.cmd supabase start -x imgproxy,logflare,vector,realtime,storage-api,mailpit,supavisor`
   (Docker must be on PATH: `C:\Program Files\Docker\Docker\resources\bin`). Applies all migrations
   on a fresh start. `npx.cmd supabase stop` to stop (data kept).
3. `npm.cmd run dev:test` → http://127.0.0.1:5175 (browser pane: launch entry `restock-testcopy`).
   Settings in `.env.testcopy.local` (git-ignored; local URL + local publishable key, see
   `npx.cmd supabase status -o env`).
4. Database direct: `docker exec -i supabase_db_restock-app psql -U postgres` (Studio: http://127.0.0.1:54323).

## Reset / refresh
- `npm.cmd run testcopy:reset`: wipe the copy and reload the snapshot `supabase/testcopy/live-data.sql`
  (git-ignored: real names, badges, counts). Clears sign-ins and personal PINs.
- `npm.cmd run testcopy:snapshot`: re-copy live data into the snapshot (read only; needs
  `npx.cmd supabase login` once, done Dec 20). Skips test_login, badge_pins, submission_guard, config_changes.
- After new migrations: `npx.cmd supabase db reset` re-applies them on an empty DB, then `testcopy:reset`.

## Test sign-ins (test copy only, never live)
- Shared PIN for first sign-in: `2580` (`TEST_COPY_PIN` in `scripts/testcopy-reset.mjs`).
- Personal PINs set so far: 70999 Test FTO = `1357`. Use `2468` for 70998 Test Supervisor and
  `1470` for 70019 when first signing in. A reset clears them (use the shared PIN again).
