-- Owner, Dec 17: crews see "(D) Portable Tank" and "(M) Main Tank", not "D Tank (full)".
-- Crews only ever take full tanks; empties stay a supervisor-only pickup list.
-- Only the names and pack notes change. Ids, PAR, stock and history stay the same.
update public.items set name = '(D) Portable Tank', pack_note = null where name = 'D Tank (full)';
update public.items set name = '(M) Main Tank', pack_note = null where name = 'M Tank (full)';
update public.items set name = '(D) Portable Tank (empty)' where name = 'D Tank (empty)';
update public.items set name = '(M) Main Tank (empty)' where name = 'M Tank (empty)';
