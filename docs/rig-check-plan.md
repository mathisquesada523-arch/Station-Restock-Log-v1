# Crew rig check: owner design (Dec 21, 2026), NOT built

Owner: "don't build yet". This is the agreed content so far. Replaces the ImageTrend Rig Check Form
(Checklists > + New > pick vehicle > Rig Check Form > Submit).

## Who / when
- Crew (badge, no sign-in, like EOM), start of every shift, day and night.
- Readings feed VPM (daily reading, Friday check). Latest reading of the day wins (VPM rule).
- Problems: go on a supervisor list in VPM to acknowledge; new damage becomes a VPM damage report.
  Vehicle status does not change automatically.

## Form (owner's list, in order)
1. Vehicle (SO-##), picked once (ImageTrend asks twice)
2. Unit number (MS###), prefill from VPM, Change allowed
3. Mileage
4. Engine hours (skip if vehicle has no hour meter)
5. EWDs and sirens working? Y/N
6. Fuel (above 3/4?) Y/N
7. DEF above 1/2, diesels only (hide for gas)
8. Any new damage? Y/N + description (-> VPM damage report)
9. Two portable radios present? Y/N + which ones (e.g. 324A, 324B)
10. All unitized items accounted for? Y/N, with the list of unitized items shown;
    next to AED: pads in date? ; next to portable suction: supplies present?
11. All lifting and moving devices accounted for? Y/N
12. Glucometer control 1 and 2
13. O2 levels: main, jump bag portable, stretcher portable
14. Two spare portables present? Y/N
15. Medications in date? Y/N
16. All cabinet supplies present and in date? Y/N
17. Any other concerns? (text)

Dropped from ImageTrend: JSUMC access card, Getac/AED/stair chair/Reeves/backboard/scoop as separate
questions (now in unitized / lifting groups), airway, bleeding control, Narcan kit, cabinets 1-7 one by one.

## Owner answers (Dec 21)
- Unit number: crews are told their vehicle + unit, so a submitted rig check UPDATES VPM: picking SO-50 +
  MS311 makes MS311 the current unit of SO-50 (VPM current assignment, not the permanent one).
- Unitized items: same list as the EOM "Unitized items" piece for now; must be editable (admin) any time.
- Lifting and moving: the devices from the ImageTrend form (stair chair, Reeves, backboard, scoop,
  immobilization/splinting, stretcher); editable list too.
- Glucometer control 1 and 2: typed numbers; owner will give the allowed range for each; out of range = error.
- O2 levels: PSI typed (main, jump bag portable, stretcher portable).

- Glucometer ranges: control 1 = 87-109, control 2 = 215-269; outside = error on screen.
- On a "No": owner answered "yes" (read as: flag for the supervisor AND ask what is missing; confirm).
- Duplicate check: shift windows 7am-7pm and 7pm-7am (fleet local time). If the same vehicle OR the same
  unit already has a rig check in this window, stop before saving: "SO-50 was already checked at 7:12 AM
  (MS311, badge 70xxx). Are you in the right vehicle and unit?" Choices: Change vehicle / unit (go back);
  Switching vehicle or unit (save, new pick becomes current); Came in early / partial shift (save as an
  extra check). Reason stored with the check and shown to supervisors. Early/partial crews may check at
  any time.

- Switching (owner clarified): a crew moved mid-shift (ambulance dies, supervisor gives another vehicle,
  another unit, or both) does a new rig check. Also check: same BADGE already did a rig check this shift
  on a different vehicle/unit -> same prompt. "Switching vehicle or unit" asks a short reason (broke down /
  supervisor reassigned / other); new vehicle + unit become current; old vehicle goes on the supervisor
  list ("crew moved off: reason"). Old vehicle status NOT changed automatically.

- Unit already on another vehicle (MS311 on SO-60 from yesterday): owner YES, the rig check moves MS311 to
  SO-50 and clears it from SO-60; shown in VPM history.
- Supervisor review (owner): checking crews' rig checks is a supervisor duty. Supervisors get a Rig checks
  list (per shift, in VPM) with Mark reviewed (who/when, like EOM), the "No" items and problems, and a
  visible "Reassign unit / vehicle" button on each check to fix a wrong pick (writes VPM history).

## Plan is complete; build only on owner yes, Docker 5175 first.
