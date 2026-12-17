# DRAFT email: Station Restock app, how to use it

**To:** FTOs, Supervisors, Admins
**Subject:** New Station Restock app: how to use it, and please send feedback

---

Hi all,

We are starting to use the new **Station Restock** app to track what each station uses and needs, and to plan restocks from Freehold. It is still in testing, so it will keep changing. Your feedback decides what changes next (see the end of this email).

**Open it here:** https://restock-v2.netlify.app/
Works on a phone or a computer. On a phone, use "Add to Home Screen" so it opens like an app.

## Who can do what

| | Log supplies used | See station stock | Send a station report | Count, jot needs, restock, deliveries | Reverse mistakes | Supplies, PAR, People |
|---|---|---|---|---|---|---|
| **EMT** (no sign-in) | Yes | | | | | |
| **FTO** | Yes | Your home station (read only) | Any station | | | |
| **Supervisor** | Yes | All stations | | Yes | Yes | |
| **Admin** | Yes | All stations | | Yes | Yes | Yes |

The app checks this on the server too, so a screen you can't use simply won't show.

## 1. Logging supplies (everyone, no sign-in)

1. Open the app. **Log supplies** is the first screen.
2. Type your badge number.
3. Pick the station you took supplies from (it shows at the top left; press **Change** to switch).
4. Tap the items you used and the amounts. Check **Used earlier this shift** if you're logging at the end of a shift.
5. Press Submit. If the signal drops, press **Try again**. The app won't count the same entry twice.

Not you? Press **Not you?** at the top right. Made a mistake? Tell a supervisor, who can reverse the entry.

## 2. Signing in (FTOs, Supervisors, Admins)

1. Press **Supervisor · Sign in** (top right, with the lock).
2. Enter your badge number and the shared PIN I'll send you separately.
3. The first time, you'll be asked to **create your own 4-digit PIN**. After that, only your PIN works.
4. After 5 wrong tries, the badge locks for 15 minutes. If you forget your PIN, an admin can reset it.

## FTOs: Station report

After you sign in, open **Station report**:
1. Pick any station. Your home station is marked "(home)".
2. Count what's on the shelf for **every item** and type the number. Type 0 when there are none. The screen shows "X of Y items counted", and supervisors can see whether it was a full count.
3. Add a note for the supervisors if you want (broken closet, expired items, anything).
4. Press **Send to supervisors**.

Nothing changes in the stock numbers until a supervisor accepts your report. **My station** shows your home station's stock (read only). If it says "No home station set", ask an admin.

## 3. How we start right now: "Jot down needs" (temporary)

Most stations haven't had a full count yet, so the "By PAR levels" numbers aren't reliable. Until counts are done, we'll use the temporary jot-down method:

**At the station (Supervisor):**
1. Go to **Stations**, then open the station.
2. Press **Jot down needs (temporary, no count needed)**.
3. Enter only what the station needs, then save. No on-hand count is required.

**Planning the run:**
1. Open **Needs**.
2. At the top, switch to **Temporarily: Inventory Needs**. The app remembers this setting on your device.
3. Pick a region. You'll see:
   - the **Freehold load list**: what to pull from Freehold for the whole region;
   - **Station drop-offs**: what goes to each station. Tap a station to open it.

**After dropping off:**
1. Press **Record restock** on the station. It pre-fills the jotted needs. Adjust anything that's different, then save.
2. Stock leaving Freehold is taken off Freehold automatically.
3. If a request is no longer needed, press **Remove request**.

Once a station gets a real count, switch Needs back to **By PAR levels**.

## 4. Supervisor guide, screen by screen

**Stations:** every station as a card, with when it was last counted. "Never counted" and "Unconfirmed" show where to start.

**A station's page:**
- **Count stock**: a full count of what's on hand. You can count by category or **by storage spot** (Front Closet and so on). Use boxes or loose items, whichever is easier. **Fill needs from PAR** suggests what's missing. A draft is saved on your device if you get interrupted.
- **Record restock**: what you brought. It pre-fills shortages, and **Fill all** / **Clear all** are there.
- **Jot down needs**: the temporary method above.
- **Numbers off? Back up to PAR**: use this after a full restock when you know the station is at PAR. It saves a count at PAR for every item that has a PAR and clears open requests. Tanks and items with no PAR are skipped. You can undo it in Activity > Counts.
- **Oxygen tanks**: full and empty tanks at the station. **Fix empties** corrects the empty count.
- **Storage spots**: name the spots and choose which items live in each, so counting follows the room.
- **Directions**: opens Apple or Google Maps to the station's address. The app remembers which one you picked.

**FTO reports:** on-hand counts and notes FTOs sent, with who sent them, when, and whether it was a full or partial count. **Accept and save** turns it into a station count (saved under your name, noting the FTO), and Needs works out shortages from PAR. You can undo it in Activity > Counts. **Dismiss** (or **Mark read** for a note only) keeps it on file and changes nothing. Old reports are under **Reviewed**.

**Needs:**
- **By PAR levels**: the real shortages (PAR minus what's on hand, plus written requests), by region, then station.
- **Temporarily: Inventory Needs**: jotted needs only (section 3).
- **Empty tanks to pick up**, then **Oxygen swap**: when you bring full D/M tanks from Station 32, record the fulls dropped and the empties picked up, one for one. Empties go back to 32 for the vendor swap. When a crew logs a full tank as used, the app adds an empty at that station automatically.

**Receive delivery (Freehold):**
- Enter what arrived as cases × boxes per case × items per box. The app shows the total before you save.
- Or press **Paste invoice lines**: paste the invoice text and the app matches each line to an item and fills in the amounts. Lines marked "check" need a look. Use **Skip this line** for anything that isn't ours.

**Activity:** everything that was saved: crew logs, counts, restocks, deliveries.
- **Reverse**: undoes one line. For a whole restock or delivery, use **Reverse all**. You'll give a short reason, and the original stays on record.
- **Counts > Undo count**: takes back a count, including Back up to PAR.
- **Remove from History** only tidies the list on your own device. It changes nothing for anyone else.

## 5. Admin extras

- **People**: add or edit staff (badge, name, position, email, access level, **home station**), **Reset PIN**, deactivate people who leave, or import a roster from a CSV file.
- **Supplies**: add, rename or deactivate items and categories, and move items between categories. Also set **Edit order** (the order items appear in), **Counted in** (for example roll or box), **Other names or codes** (used to match invoices), **Freehold only**, and **Restocked from** (for example, oxygen comes from Station 32).
- **PAR**: set the target for each item at each station (blank = default, 0 = not kept here). You can save a station as a template, or **Use template** to copy one onto another station.
- **Make this the main station**: on a station page, picks the region's main station.
- **Delete for good** (Activity): removes a test or junk entry completely. Normally, use Reverse instead.

## 6. Please use the Feedback button

Every screen has a **Feedback** button at the top. Tap it, choose a problem or an idea, and write a sentence or two: what you were doing, what went wrong, or what would make it easier. It takes 20 seconds. It automatically records which screen you were on and your device, so you don't need to explain that.

**Every piece of feedback is read, and most of what's in the app today came from it.** Confusing wording, a missing item, a wrong number, an idea: send it all. Nothing is too small.

Thanks for helping get this right.

[Your name]
