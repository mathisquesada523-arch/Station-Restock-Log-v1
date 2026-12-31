# Local test copy (safe testing, never touches live)

A full copy of the app on this PC: local Supabase in Docker (database, `staff-login` sign-in)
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
  (git-ignored: real names, badges, counts). Clears everyone's own passwords.
- `npm.cmd run testcopy:snapshot`: re-copy live data into the snapshot (read only; needs
  `npx.cmd supabase login` once, done Dec 20). Skips test_login, badge_pins, staff_logins, login_settings, submission_guard, config_changes.
- After new migrations: `npx.cmd supabase db reset` re-applies them on an empty DB, then `testcopy:reset`.

## Test sign-ins (test copy only, never live)
- Username = first initial + last name (`tfto` Test FTO, `tsupervisor` Test Supervisor).
- Everyone starts on the starting password, `TEST_PRESET_PASSWORD` in `.env.testcopy.local` (git-ignored),
  and must choose their own at first sign-in. A reset puts everyone back on it.
- Never write the starting password in Git: it is the real one.

## Throwaway copy without private files (Grok, or any other computer)
For a computer without the owner's snapshot and settings. Made-up people only. Not on the owner's PC: it would
use the same ports as the test copy. The SQL is tested; the whole recipe has not been run start to finish yet.
1. Docker running, repository cloned, `npm ci` done.
2. `npx supabase start -x imgproxy,logflare,vector,realtime,storage-api,mailpit,supavisor` (runs every migration in
   the branch, new ones included).
3. Make `.env.testcopy.local` (git-ignored) with `VITE_SUPABASE_URL=http://127.0.0.1:54321`,
   `VITE_SUPABASE_PUBLISHABLE_KEY=` the local publishable key from `npx supabase status -o env`, and `VITE_TEST_COPY=1`.
4. Add test people in Studio (http://127.0.0.1:54323, SQL editor):
```sql
insert into public.app_users (badge, display_name, role, email) values
  ('T1', 'Test Admin', 'admin', 'admin@example.com'), ('T2', 'Test Supervisor', 'supervisor', 'supervisor@example.com'),
  ('T3', 'Test Fto', 'fto', 'fto@example.com'), ('T4', 'Test Emt', 'emt', 'emt@example.com');
insert into public.login_settings (preset_hash, elevated_hash)
values (extensions.crypt('Throwaway1!', extensions.gen_salt('bf', 10)),
        extensions.crypt('Throwaway1!', extensions.gen_salt('bf', 10)))
on conflict (id) do update set preset_hash = excluded.preset_hash, elevated_hash = excluded.elevated_hash;
```
5. `npm run dev:test`, open http://127.0.0.1:5175, sign in as `tadmin`, `tsupervisor`, `tfto` or `temt` with the
   made-up starter above, then choose a password. It works only on this throwaway copy.
6. Start over with `npx supabase db reset`, then step 4 again.
