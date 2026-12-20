# Plan: edit counts, set-aside extras, Add, oxygen bottles (Dec 20, 2026)

Status: **draft, waiting for the owner's OK and answers below.** Nothing built.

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
