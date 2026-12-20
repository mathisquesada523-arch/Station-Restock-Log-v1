# Plan: edit counts, set-aside extras, Add, oxygen bottles (Dec 20, 2026)

Status: **owner answered (Dec 20); build order 1 → 2 → 3.** Nothing built yet.

## 1. Edit count shows what's there now

- Station page > Edit (and Continue count) opens the count with **every item filled with today's on-hand number** (last count, minus crew use, plus restocks), not only the items from the last count.
- You fix only what is different; only changed numbers are saved (as today).
- A draft kept on this device still wins for the items you already typed.

## 2. Count only to PAR, set the extra aside, then "Add" it somewhere else

During a count:
- Each item gets a small **"Extra taken out"** box (shown when the count is above PAR, or by a tap).
- Example: Station 22 has 14 gloves, PAR 10. You count 14, put 4 aside: the count saves **10 on the shelf** and **4 set aside from Station 22**.
- Set-aside items wait in a **"Set aside" list** (who, from where, when) until they are added somewhere.

On any station page, a new **Add** button:
- Asks **where the items came from**:
  - **Set aside from a station** (lists what is waiting, e.g. "4 gloves from Station 22, set aside by you"), or
  - **Freehold** (normal restock, as today), or
  - **Other / not sure** (stock just goes up, with a note).
- Pick items and how many, then Save. The receiving station goes up, and the set-aside item is marked used.
- Everything shows in Activity and can be reversed there.

## 3. Oxygen: each bottle tracked by its number

How it works today (owner): mains keep 8-9 fulls. A supervisor takes fulls from a main (or any station that has extras) to a sub that needs them. Empties go back to the main or straight to Station 32. At 32 the vendor swaps empties for fulls. Crews also stop at a main after a call (e.g. MS231 at Station 21 after the hospital) and swap there.

Plan:
- **Bottle list** (admin): every bottle number, size (D or M), status (full / empty / out for fill), and where it is now (station or "with <person>").
- **Oxygen move** screen (supervisor): from a station, to a station (or "Station 32 / vendor"). Type or pick the bottle numbers moved, full or empty. Example: take bottles 1043 and 1051 (full) from Station 21 to Station 23, pick up empties 0988 and 1002 at 23 and take them to 32.
- **Crew log:** when a crew logs a D or M bottle used, they type the full bottle number they took and the empty number they left (both optional at first?). The empty is placed at that station.
- **At 32:** the vendor swap marks empties as gone for fill and the new fulls as at 32.
- Station counts and Needs use the bottle list for oxygen (fulls per station vs PAR), so you no longer count tanks by hand.

## Questions for the owner

1. **Bottle numbers:** how many bottles in total (roughly), and what do the numbers look like (e.g. 4 digits, letters too)? Is there a barcode or sticker we could scan with the phone camera, or is it typing only?
2. **Crews:** should crews type bottle numbers when they log a used tank, or only supervisors when they move bottles? (Typing on every call is slower; leaving it to supervisors means crew-level bottle use is a count, not a number.)
3. **Where is the list of bottle numbers today** (paper, spreadsheet, vendor)? If there is a spreadsheet, we can load it instead of typing every bottle.
4. **Vendor swap at 32:** does the vendor give back the *same* bottles later, or different numbers? (Affects whether a bottle "goes out for fill" and comes back, or is retired and replaced.)
5. **Set aside:** who can set aside and Add: supervisors only, or FTOs too? Should set-aside extras that are never added somewhere show a reminder after a day or two?
6. **Order:** build 1 (Edit count) and 2 (set aside + Add) first, and oxygen bottles after your answers? Oxygen bottles needs a database change (new tables) and is the biggest piece.

## Owner answers (Dec 20, 2026)

1. **Bottle numbers:** portable (D) bottles **D0001-D0326** (326 bottles); main (M) bottles **M001-M053** (53 bottles). Typing (no barcode mentioned). Seed all 379 bottles.
2. **Crews log it** (owner agrees). Plan: when a crew logs a D or M tank used, a short box asks for the **full bottle number they took** (type digits only, the app adds D/M and leading zeros) and, optionally, the empty they left. Never block the log if they skip it; supervisors can fix bottles later.
3. **Today they track bottles in D4H**, but only supervisors can use D4H, so many bottles are not where D4H says. The app becomes the field record; no D4H import (locations there are unreliable). Start with every bottle "location unknown" and let counts/moves place them.
4. **Vendor swap at 32:** the vendor picks up empties and drops off the fulls from their last pickup, so **the same bottles come back**. A bottle goes empty → "out for fill (vendor)" → full at Station 32.
5. **Set aside and Add:** supervisors **and FTOs** can do both.
6. Not answered: default order 1 (Edit count) → 2 (set aside + Add) → 3 (oxygen bottles, needs owner yes before the migration goes live).

Extra idea for 3: a station's oxygen count asks for the bottle numbers present (quick list), which places bottles whose location is unknown.
