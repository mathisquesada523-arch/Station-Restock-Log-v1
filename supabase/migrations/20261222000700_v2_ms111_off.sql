-- MS111 is not a West unit any more (owner, Dec 22, 2026): turned off, not deleted, so any history stays
-- and it can be turned back on in EOM > Roster. Changes one row. Safe to run twice.
update public.eom_kits set active = false where label = 'MS111' and active;
