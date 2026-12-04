# Cross-device sync failure: root-cause audit

## Confirmed from the supplied browser log

- The browser is online.
- Local garden initialization finishes: `gardenLoading` changes from `true` to `false`.
- `accountMismatch` is `false`; the local account-owner guard is not blocking sync.
- Authentication finishes loading but still has no authenticated user: `authLoading=false`, `authenticated=false`, `readyUser=false`.
- The orchestrator skips initial sync with `no-authenticated-user`. No plant/photo exchange is attempted by that browser session.

This isolates the web-side gate to session recognition. It does **not** prove that the account credentials are wrong; a missing, unforwarded, expired, or not-yet-refreshed session cookie can produce the same state.

## Confirmed code-level weaknesses

1. **Session state could remain stale.** The auth hook loaded the session on mount and refreshed after an in-app login, but did not re-check when a mounted PWA returned to the foreground. The session request also did not explicitly state `credentials: "include"`.
2. **Worker version mismatch was diagnostic-only.** The frontend logged a stale/mismatched Worker marker but still proceeded with sync requests.
3. **D1 health checked connectivity, not compatibility.** `SELECT 1` succeeds even when required columns or migration-created triggers are absent.
4. **Photo diagnostics hid database errors.** The Worker returned one generic 500 message for any query failure, so the UI could not distinguish missing schema from other failures.
5. **Photo tombstone behavior depends on migration state.** Migration `0005_preserve_deleted_photo_tombstones.sql` replaces the old hard-delete trigger with `mark_removed_plant_photos`. If the old cleanup trigger remains or the tombstone trigger is missing, photo rows can be physically deleted when a gallery reference is removed. The new health check validates both the required trigger and absence of the legacy hard-delete triggers.
6. **The service worker is not the likely API-cache cause.** Its fetch handler explicitly bypasses same-origin `/api/` requests; authenticated API responses are not stored in Cache Storage.

## Other possible causes once the session and schema gates pass

The photo path can still fail because of:
- a plant row missing from the cloud or marked deleted;
- a photo reference missing from the plant's `photo_ids` / primary `photo_id`;
- a deleted-photo tombstone that still conflicts with a stale client reference;
- a missing/deleted photo metadata row or missing/truncated `photo_blob`;
- a photo ID referenced by more than one active plant;
- a photo row owned by another plant;
- a binary upload rejected for unsupported MIME type, invalid dimensions/date metadata, size above 400 KiB, or an HTTP 409 ownership conflict;
- a network failure during upload/download or a local IndexedDB write failure.

These are not yet confirmed for the seven photos. The read-only pair-level diagnostics must run successfully before assigning a cause to each one.

## What the new branch changes

- Re-checks auth session state on focus, pageshow and visibility changes; explicitly includes session cookies and logs only safe response metadata.
- Makes Worker/D1 compatibility a hard precondition before plant sync.
- Checks required Better Auth tables, D1 columns and photo deletion trigger definitions without reading user rows.
- Returns missing columns/triggers from the read-only photo diagnostics endpoint.
- Keeps all writes, migrations and photo repair/rebinding out of the diagnostic path.

## Still requiring production evidence

- The deployed Worker build marker and `schemaReady` response.
- Whether production D1 is missing any required columns or tombstone triggers.
- Whether the web session endpoint returns a user/session when called with the browser's valid cookie.
- The actual per-photo statuses for the seven problematic references.

No production migration has been applied. No plant, photo, Blob, IndexedDB record or photo relationship has been modified by this audit.
