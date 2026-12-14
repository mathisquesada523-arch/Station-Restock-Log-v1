# Busy-agency scenario run (Dec 14, 2026)

How the test was run: `tests/db/scenarios.test.js` (41 tests, all passed) runs the real migrations in offline Postgres. No live data was touched. It uses placeholder numbers: PAR on 16 items, opening counts at all 10 stations and the hub, 30 EMTs making 820+ entries, restocks, a 3000-glove delivery, voids and admin edits. Run it again with `npx vitest run tests/db/scenarios.test.js`.

The crew log was also clicked through at phone size against the live database. Nothing was submitted and there were no console errors. Signed-in screens were not clicked through because they need the owner's PIN.

## What works
- **Setting PAR:** the default rule gives main 10 and sub 4; the hub is the sum. Station overrides work: set, edit, 0 = not kept, and clear back to default. Every change is audited, and only admins can change PAR.
- **Usage:** a submission sent 3 times counts once, and duplicate items in a cart are combined. Bad badges, inactive badges, the hub as a station, quantity 0 or 101, and an empty cart are all refused with plain messages. Big grabs are flagged.
- **Visibility:** each role sees only what it should (FTO, director, anon). The ledger cannot be edited or deleted.
- **Restocks and deliveries:** partial restocks leave the rest open. A restock that takes a station below zero is reported. Delivery maths is kept on each line. Voids restore stock.
- **Speed:** after about a week of entries (2,580 rows), Needs takes 43 ms and all-station stock takes 59 ms.

## Problems, most important first
1. **Units are ambiguous (biggest risk).** For gloves, the "case of 10" note, the crew's "1", PAR 3 and a hub delivery of 3000 single gloves are all different units. The crew form never says box or each, and no screen sets an item's unit. Each item needs one counting unit, shown everywhere.
2. **Counting has no box helper.** The walkthrough and hub count take one typed number. You asked for "sealed boxes × units per box + loose by hand", and only Receive delivery has that maths. **Not built yet.**
3. **Restock ignores PAR shortfall.** Needs says Station 31 needs 11 items, but its Restock screen is empty because it only lists walkthrough requests. It should pre-fill from Needs.
4. **"Used earlier this shift" can hide usage.** It is stamped at 07:00/19:00. If the station was counted after that time, the usage does not lower on-hand.
5. **Two supervisors can fill the same need.** Both are accepted (10 delivered for a need of 5) with no warning.
6. **Review is too thin for a busy agency.** It shows the last 14 days, max 200 rows (about 2 days of entries), with no filter by badge, station or item.
7. **The badge limit is 12 entries per hour.** A busy crew could hit it.
8. **The "count again?" popup fires too often.** It appears for any count at that station in the last 48 h, even when you are spot-checking a different item.
9. **The flag threshold is one number (20) for every item.** There is no admin screen to set it per item: 20 pads is normal, 20 Narcan is not.
10. **Deactivating an item hides it with no warning.** Its open needs and stock vanish without a prompt.
11. **The hub has no "order from vendor" list.** Needs excludes the hub.
12. **Items marked "not kept here" (PAR 0) still show** in that station's walkthrough.
13. **Crew cannot undo their own typo.** Only a supervisor can void an entry.
14. **Crew log screen (seen in the browser):**
    - The badge is only checked at Submit, after the cart is filled.
    - The "70001" placeholder looks like a pre-filled value.
    - There is no cart summary before Submit, and searching hides items already picked.
