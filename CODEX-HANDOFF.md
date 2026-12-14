# Restock v2 handoff — December 14, 2026

Claude stopped on `rebuild-v2` after testing and writing up the findings. In the last Git check, local HEAD was `01a95de` and GitHub was at `6a504ca`. The two local commits were notes-only.

Claude reported 41 passing offline busy-agency scenarios and 14 findings. It used placeholder data and reported no live database writes. Claude checked the crew logging screen at phone size without submitting. Signed-in Counts, PAR, and Needs still need a browser check.

Claude's uncommitted files are `SCENARIO-REPORT.md` and `tests/db/scenarios.test.js`. Preserve both. The findings are still open.

Next step: Read `SCENARIO-REPORT.md` and confirm which fix to tackle first: consistent units and box counting, or populating Restock from Needs.

Use one editing agent at a time. A push to `main` deploys the live Netlify site and requires owner approval. Keep credentials out of notes and output.

## Bookmark: Codex takes over while Claude is paused

Start here when returning from Claude's usage interruption. The owner authorized Codex to continue improving `rebuild-v2`, run the offline busy-agency checks, and update this handoff as work is verified. Preserve Claude's scenario report and tests.

### Codex checkpoint

- Added a box calculator to station walkthroughs and hub counts. It fills in the existing on-hand field and never infers units from a pack note. Existing quantities keep their meaning.
- Restock includes PAR shortages after subtracting open walkthrough requests for the same item. It keeps the original request links and refreshes data on a new restock.
- Crew can review and adjust the selected items before submitting even when filters hide them. The badge input now uses instructional placeholder text.
- Preserved Claude's scenario report and test suite. Cleaned up two lint findings and added an assertion to the existing PAR scenario.
- Verified locally: lint, production build, 136 tests including all 41 busy-agency scenarios. Signed-in browser checks still pending. No push, deployment, or live Supabase action in this pass.
- Next: reproduce and address the duplicate-restock case with two supervisors offline. Also open: catalog-wide counting units, backdated usage around a count, signed-in phone checks, and production sign-in readiness.

### Owner correction and product direction

Box counting is for the Freehold hub only. Station walkthroughs keep direct counts. Verified lint, build, and all 136 offline tests after the change.

Suggested workflow to discuss with the owner: truck readiness and quick usage, supervisor exception triage, Freehold pick and pack, station receipt, then a vendor reorder draft for what Freehold cannot cover. Keep the NJ BLS minimum, agency PAR, and vendor case sizes separate.

### Owner clarification: regional supply workflow

- Restock tracks supplies at stations: usage, stock, restock, and reordering. Truck checklists and monthly expiration checks are separate agency workflows. Patient information is outside scope.
- Supervisors cover assigned primary regions and can cover a secondary region when its usual supervisor is unavailable. Exact assignment and handoff rules are still open.
- Show the total load for a region, then break down the same load by station so a supervisor can see what goes to each stop. Freehold is the hub and the only place with sealed-box counting.
- Vendor reorder details are still open. Freehold shortages could produce a reviewable list once the agency confirms its ordering process. Expiration tracking is not a current priority.
- The existing Needs view already has region totals and station details. Build on it when designing the regional pick list and tracking partial fills.

### Supervisor UI pass

- Display the existing hub name as Freehold. The database name and ID are unchanged.
- Freehold PAR can be entered directly or calculated from sealed boxes, units per box, and loose units. Other locations use direct entry. Switching locations cannot reuse a prior location's loaded overrides for editing.
- Restock Needs uses actionable language, expandable stock discrepancy explanations, and a region load list with quantities by station. Supply Activity opens on all recent entries with an on-page item/station/badge filter.
- View the read-only sample at http://localhost:5173/sample-workspace.html with the dev server running. It disables the database client and uses example rows. HTTP 200 verified; automated browser rendering was blocked by the host.
- Verified production build, lint, and 136 tests. Still to do: review the sample and signed-in UI visually, then tackle multi-supervisor restock coordination.
