# Restock v2: Backlog (not in v1 scope)

These are ideas that came up and aren't in the brief. They're parked here instead of being built.

- **Offline queue for the EMT log.** The design is already replay-safe (`client_submission_id` and `occurred_at`).
- **Expiry alerts** (push or email) beyond the simple "expiring soon" list.
- **PAR suggestions from usage trends**, and a call-volume factor (`par_volume_factor`).
- **Stronger EMT identity:** a short per-EMT PIN or a per-station QR code (OQ-1).
- **Ambulances as locations** (truck-level stock).
- **Importing legacy `supply_logs`** as historic usage (they're in the backup folder).
- **Custom SMTP** (for example Resend or Postmark) for invite and reset emails at scale (OQ-11).
- **Multi-agency onboarding.** Only `organization_id` exists in v1.
- **Barcode scanning** for items.
- **Push notifications** for supervisors when needs are waiting.
- **Purchasing and vendor management** (out of scope in the brief).
- **Scrubbing the old supervisor code from the public Git history,** or making the repo private (owner's call, still open from Nov 2026).
