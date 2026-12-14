# Restock v2: Test Plan

Every slice ends with `npm run lint`, `npm run build` and `npm test`, all green, before it's committed.

## 1. Database tests: ledger and PAR maths (`npm run test:db`)

**How:** the migrations run inside **PGlite**, a real Postgres compiled to run in Node, with no Docker and no internet. A small stub provides the `auth` schema, so `auth.uid()` and the anon/authenticated roles behave like Supabase. This tests the **actual SQL** the app uses, not a copy, and it never touches a live database. The new dev dependencies need approval at Gate 1.

**Ledger cases:**
1. No events: on-hand 0, and "never counted".
2. Count 10, then count 7: on-hand **7**. A count sets, it doesn't add.
3. Count 10, then usage 3: on-hand 7.
4. A usage that happened *before* the latest count (by `occurred_at`) doesn't change on-hand.
5. Transfer 4 from Main 31 to Sub 32: Main −4, Sub +4, and the totals are unchanged.
6. **Partial restock:** need 10, transfer 6 against the need: filled 6, remaining 4, still open. A second transfer of 4: remaining 0, closed.
7. Over-fill: need 5, transfer 8: remaining 0 and no error. The extra 3 still lands in the stock.
8. **Void:** usage 3, then void: on-hand is back to before. A second void of the same event is rejected. A count can't be voided.
9. A delivery of 100 to the hub: hub +100.
10. **Negative on-hand:** count 2, usage 5: on-hand −3 with `check_flag = true`, and nothing is blocked.
11. Two supervisors count the same station within 48 hours: the second gets "needs confirm" with the first person's name and time. With `confirm_recount = true` it records, and the latest count wins.
12. Ledger rows refuse UPDATE and DELETE, even as the table owner.
13. "Last counted by" and "last restocked by" return the right person and time.
14. A hub count session that runs past midnight is one session, and its counts apply.

**PAR cases:**
1. Sub, 2 ambulances, `par_per_ambulance` 3: PAR 6.
2. Main, 2 ambulances, 3 per ambulance, buffer 5: PAR 11.
3. An override of 20 wins. Removing it goes back to the default.
4. A fractional per-ambulance value (0.5 × 3) rounds up to 2.
5. Hub default = the sum of the active stations' PARs. An inactive station isn't counted.
6. Shortfall = greatest(PAR − on-hand, 0).

**`submit_usage` cases:**
1. An unknown badge, an inactive badge, an inactive station or an inactive item: rejected with a plain-English message.
2. Qty 0, a negative qty, or a qty above the hard max: rejected.
3. A qty above the item's flag threshold: accepted and flagged.
4. Repeating the same `client_submission_id`: one copy stored, and the same receipt returned.
5. The badge's hourly limit + 1: rejected with "Too many submissions, ask a supervisor".
6. The receipt contains no stock numbers.

## 2. RLS matrix test (`npm run test:rls`)

**Offline:** the same PGlite setup switches between `anon` and `authenticated`, setting the user id for each seeded role. It tries every cell in `RLS-MATRIX.md` and prints this grid:

```
table/function            anon  emt*  fto  sup  admin  dir
stock_events SELECT       PASS  PASS  PASS PASS PASS   PASS
...
```

**Live (after Gate 1, against the new v2 project only):** the same checks run over the real Supabase REST API. They use the publishable key and test accounts, so the real policies, grants and PostgREST are covered. The test accounts are created by the owner, or by a one-off admin step the owner approves, and they're deactivated after testing. Results go in `PROGRESS.md`.

\* "emt" = anon carrying a valid badge through `submit_usage`.

## 3. Front-end tests (`npm run test:unit`, with Vitest)

Each of these has its own test file:
- Formatting times in America/New_York, including the DST change and a count that crosses midnight.
- The usage-form logic: remembering the badge and station, ordering recent and common items, clamping +/−.
- Parsing the roster CSV: quotes, blank lines, duplicate badges, and a missing email for a supervisor.

## 4. Browser smoke test (`npm run test:e2e`)

This is the approach that already worked in `_recovery/restock`: headless Chrome through the DevTools protocol. It needs no new dependency and blocks every external request. The app is pointed at a local mock of the Supabase endpoints that it needs.

The test covers:
- The EMT logging 2 items in under 5 taps after picking a station.
- Wrong-role routing (an FTO can't open the supervisor screens).
- A walkthrough to the Needs view to a partial restock, with the remainder still showing.
- The feedback button opening on every screen.
- Dark mode following the device.

## 5. Manual click-through (at Gate 2)

There will be a click-by-click "how to verify" list in `PROGRESS.md` for each slice, run on a phone-sized screen and on a tablet-sized screen.

## 6. What these tests can't prove

- That real phones and GETAC tablets feel fast enough. That needs a field try with 2 or 3 people.
- Email delivery of invites. Supabase's built-in email is rate-limited (OQ-11).
- Netlify headers and caching. That needs the preview deploy.
