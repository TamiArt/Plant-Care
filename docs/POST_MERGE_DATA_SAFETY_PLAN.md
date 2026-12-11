# PlantCare: post-merge data safety and production completion plan

Base: merged PR #58 (dbee2f01c38444c21a41fe9b709c6d5ecbdd158f).

This plan separates code readiness from production readiness. A passing CI run does not prove that the production D1 databases, Cloudflare Worker, phone archive, or second device are ready.

## Safety invariants

- The phone's existing IndexedDB remains a protected source until its export is validated and a second copy exists.
- Never clear browser storage, delete the phone's IndexedDB, or replace it with an empty database during cutover.
- Never apply garden migrations to the existing authentication D1.
- Do not import an archive or enable production sync until the destination schema and Worker are verified.
- Do not report success for an export, import, or sync until every required data section is confirmed.
- Production D1 migrations and Worker deployment require explicit human approval after archive validation.

## Phase 1 — Local data and account ownership safety

- [x] Require explicit ownership confirmation for populated local plants/photos when the owner marker is absent.
- [x] Include legacy unscoped global notes in the ownership-confirmation decision.
- [x] Preserve local plants, photos, notes and owner marker when leaving an unclaimed or mismatched account.
- [x] Require loaded global notes before syncCloud() reports success.
- [x] Do not mark notes ready when an IndexedDB read fails.
- [x] Block note edits/imports and full backup export while the local notes snapshot is loading.
- [x] Keep edits/imported notes in local-only storage until account ownership is confirmed.
- [x] Prevent note save/import operations from writing to another account before ownership confirmation.
- [x] Require cloud acknowledgement of global notes before a normal logout can clear local data.
- [x] Extract the logout sequence into a testable safety function with fail-closed behavior.
- [x] Test sync failure, slow note loading, cloud acknowledgement failure, auth logout failure, account mismatch, and cleanup failures.
- [x] Run full CI, production frontend/Worker checks, build and isolated local D1 migration validation (281 tests passed, 0 failed).

## Phase 2 — Inspect and validate the phone archive

Do not proceed until the user attaches the newly exported phone archive and two copies are retained.

Validate:
- JSON parses and identifies as PlantCare backup version 5.
- photosIncluded is true and photosComplete is true.
- Active/deleted plant counts and unique IDs.
- All plant fields, care settings, watering/misting/fertilizing histories, reminders and per-plant notes.
- Global notes, including deletion tombstones.
- wateringSnapshots coverage.
- Every photo has a unique ID, existing plant owner, valid MIME type, dimensions, byte length and valid binary payload.
- Every active plant photo reference has a matching Blob.
- Unreferenced photo rows are retained and have a valid plant owner.
- Total photo count and total bytes reconcile with the phone's local diagnostics.

Produce a validation report before any import or production database write. If any mismatch exists, stop and preserve the source archive.

## Phase 3 — Complete code-level sync hardening

- [x] Review plant merge logic for clock skew and concurrent edits from two devices; ordinary fields use LWW while append-only care histories and photo tombstones are merged independently.
- [x] Ensure care histories and photo tombstones merge as unions and cannot be lost by stale snapshots; the Worker re-reads persisted state and returns retryable HTTP 409 if convergence is not confirmed after bounded attempts.
- [x] Ensure deleted plants/photos cannot be resurrected by an older or future-dated snapshot; deletion tombstones win over active snapshots regardless of client clock skew, and deleted photo IDs cannot be uploaded again.
- [x] Give plant metadata, photo gallery metadata, Blob transfer and global notes separate request/acknowledgement paths; a photo membership mismatch stops Blob transfer and reports the exact unresolved references.
- [x] Ensure partial photo failures remain retryable without claiming the entire garden is synced; all eligible photos are attempted, any failed item fails the batch, and transient plant-sync and photo-PUT/network failures receive up to three bounded attempts.
- [x] Add deterministic tests for duplicate photo uploads, stale/deleted photo conflicts, concurrent history/tombstone merges and retryable sync conflicts; retries are limited to transient transport/server errors, not ownership or validation conflicts.
- [ ] Complete a live two-device round-trip test and an isolated D1-backed endpoint integration test after the production schema and Worker are safely available; current unit tests and isolated migration-chain validation do not replace this acceptance test.

## Phase 4 — Production database preflight and migration

- [x] Verify in version-controlled Wrangler config and preflight code that AUTH_DB and garden DB bindings point to the intended, different database IDs.
- [x] Implement read-only checks for Better Auth tables/columns and absence of garden tables in the authentication D1; no SQL write or migration command is issued against it.
- [x] Implement read-only inspection of the garden migration ledger, required tables/columns, tombstone trigger and unsafe cleanup triggers.
- [x] Add a dedicated manual GitHub Actions workflow that inspects both production D1 schemas only; it supports either a genuinely empty garden D1 (_cf_KV only) or a fully migrated garden D1.
- [ ] Run the read-only workflow after this branch is merged and confirm the production Environment has CLOUDFLARE_D1_API_TOKEN with D1 Read permission and CLOUDFLARE_ACCOUNT_ID; do not paste credentials into chat.
- [ ] Only after the preflight and archive validation pass, and after explicit user approval, run the production garden migration workflow.
- [ ] Re-run the read-only schema preflight and retain its output.

Never run a blanket migration command against the old authentication D1. In particular, migration 0002_photo_blob.sql drops and recreates plant_photos; it must only run against the intended new garden D1 after its preflight.

## Phase 5 — Worker deployment and runtime verification

Code-level deployment safeguards are already present in `.github/workflows/deploy-production-worker.yml` on `main`:

- [x] Production deployment is manual; routine pushes cannot deploy the Worker.
- [x] Require an explicit `confirm_production_deploy=true` input.
- [x] Run tests, type checks, production build and isolated local migration validation before production access.
- [x] Require Cloudflare Worker credentials and a separate D1 token with read access to both databases.
- [x] Run the read-only production D1 preflight before changing the Worker.
- [x] Run Wrangler dry-run before deployment.
- [x] After deployment, check the exact Worker build marker, D1 connectivity, both schema readiness flags, complete migration ledger, no pending migrations, no ledger conflicts and no blocked migration execution.
- [ ] Run the production deployment workflow only after the live Phase 4 preflight and garden migration have succeeded, with explicit user approval.
- [ ] Verify authenticated login/session using the existing account.
- [ ] Verify authenticated plant sync and global notes endpoints.
- [ ] Verify photo upload, membership diagnostics, download and deletion.
- [ ] Confirm failures are visible and do not clear local IndexedDB data.

The workflow and guards are prepared, but no production Worker deployment or runtime verification has occurred. A successful Vercel frontend build alone is not evidence that the Worker or D1 is ready.

## Phase 6 — Controlled restore and two-device acceptance

The existing desktop backup-import flow is the controlled restore path: it parses the v5 archive, validates all photo payloads, writes plants and Blobs in one IndexedDB transaction, synchronizes global notes, then waits for the authenticated garden sync to acknowledge plant metadata and active gallery Blobs. A failed cloud acknowledgement leaves local data intact and reports that cloud restore is incomplete.

- [x] Confirm the desktop import flow does not report success until global notes and garden sync return successful acknowledgements.
- [x] Make merge-mode restore reconcile duplicate plant IDs using the same LWW/history/gallery/tombstone merge rules as device sync instead of silently ignoring archive updates.
- [x] Make merge-mode restore retain valid local photo Blobs, accept newer archive photo records, repair invalid local Blobs from the validated complete archive, and preserve unrelated photo rows.
- [x] Add an idempotent 30-plant / 53-photo restore regression test, including 28 active plants, 2 deleted records, 34 active gallery references and preserved unreferenced photo rows.
- [ ] On desktop, sign in to the same account as the phone and verify account ownership is confirmed with no mismatch.
- [ ] Import the validated v5 archive in **Merge** mode on desktop only after Worker and schema health are green. Do not clear phone IndexedDB.
- [ ] Wait for explicit server acknowledgement of all 30 plant records, the 34 active gallery photo references/Blobs and 2 global notes. The 19 unreferenced photo rows remain preserved in the local archive but are not uploaded as active gallery photos because no active plant references them; two missing photo references belong only to deleted plants.
- [ ] Confirm all 53 archive photo rows remain present locally on desktop after import; confirm the active gallery photos render in the desktop UI.
- [ ] Compare active/deleted plant counts, active gallery photo references, photo Blob integrity, care histories, per-plant notes, global notes and tombstones.
- [ ] Edit a plant on desktop and verify it on phone.
- [ ] Edit a plant on phone and verify it on desktop.
- [ ] Add, replace and delete a photo on each device and verify both directions.
- [ ] Test offline edits followed by reconnect and confirm no history or photo tombstone is lost.
- [ ] Observe sync for 24–48 hours and review diagnostics.

## Completion criteria

PlantCare is considered operational only when:
1. All code checks and integration tests pass.
2. The phone archive is validated with no unexplained missing records or Blob payloads.
3. Production garden D1 and authentication D1 pass separate schema checks.
4. Production Worker health and authenticated endpoints pass.
5. The two-device round trip passes for plants, photos, care histories and global notes.
6. No local-only records remain pending and no destructive cleanup was needed to make sync appear successful.

Until all criteria are met, the application is code-prepared but not end-to-end production-verified.
