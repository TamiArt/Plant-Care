# Production garden D1 recovery runbook

## Current verified state

This runbook supersedes the older assumptions in `D1_PARALLEL_RECOVERY_PLAN.md` about a single application database.

- Worker: `plantcare-api`.
- `AUTH_DB` -> `plantcare-db`, database ID `55937f6a-40ff-4cc9-bb5d-1ae53031e289` (Better Auth).
- `DB` -> `plantcare-garden-data`, database ID `4b4c5813-7736-4924-98fa-965912eb6319` (garden application data).
- Production bindings were inspected in the Cloudflare dashboard and match the reviewed Wrangler configuration.
- Read-only SQL inspection of `plantcare-garden-data` returned only the Cloudflare system table `_cf_KV`. No app tables, migration ledger, or app triggers were present at inspection time.
- The phone and desktop diagnostics both reported authenticated sessions, HTTP 200 for auth and Worker health, but `schemaReady: false`.
- The local IndexedDB diagnostic reported 28 active plants, 2 deleted plant records, 55 photo records with non-empty Blobs, 16 unreferenced photo records, and no missing active photo references. These are device-local counts, not cloud counts.
- No production migration, data import, Worker deployment, or binding change has been performed as part of this recovery.

## Non-negotiable safety boundaries

1. Never apply garden migrations to `plantcare-db`. It is the authentication database.
2. Only `plantcare-garden-data` may receive the garden migration chain.
3. Never run `0002_photo_blob.sql` manually or against a populated database: it drops and recreates `plant_photos`.
4. Do not clear, replace, or delete either device's IndexedDB. Keep the phone backup and current local garden intact.
5. Do not import a phone JSON backup directly into D1. It is an application backup, not a D1 SQL snapshot.
6. Do not deploy the Worker or enable normal sync until the production D1 schema and ledger pass the read-only verifier.
7. Keep production migration and Worker deployment as separate manually confirmed operations.

## Migration chain

The expected ordered ledger contains these eight files:

1. `0001_initial.sql`
2. `0002_photo_blob.sql`
3. `0003_photo_gallery.sql`
4. `0004_care_preferences.sql`
5. `0004_photo_deletion_tombstones.sql`
6. `0005_preserve_deleted_photo_tombstones.sql`
7. `0006_photo_deletion_timestamp.sql`
8. `0007_global_care_notes.sql`

The two `0004` files are ordered lexicographically after the shared numeric prefix. Do not rename them without a coordinated ledger migration.

The photo tombstone trigger is introduced by 0005 and uses `plant_photos.deleted_at`, introduced by 0006. No application writes may occur between those migrations. The full chain must complete before the Worker is deployed or sync is enabled.

## Stages and exit criteria

### Stage 1 — code and migration validation

- Run `npm run check` on this branch.
- Apply the complete migration chain to isolated local D1.
- Run `scripts/verify-photo-tombstone-migration.mjs` against local D1.
- Confirm that removing a photo ID from a plant marks the photo row with `deleted_at`, preserves the `photo_blob` bytes, and leaves no legacy hard-delete trigger.
- Confirm the local migration ledger contains all eight filenames in the expected order.

Exit criteria: all tests, type checks, production build, local migration apply, and tombstone integration check pass.

### Stage 2 — read-only production preflight

Run `node scripts/verify-production-d1-preflight.mjs --allow-empty-garden` with dedicated D1 credentials.

It must verify, before any production write:
- exact binding names and database UUIDs;
- all required Better Auth tables and columns in `plantcare-db`;
- no garden tables accidentally exist in `plantcare-db`;
- `plantcare-garden-data` contains exactly `_cf_KV` and no other schema objects.

The workflow repeats the empty-garden check immediately before migration. Any mismatch must fail closed.

Exit criteria: the preflight passes without writing to either database.

### Stage 3 — production garden schema initialization

Only after Stages 1 and 2 pass, manually dispatch `.github/workflows/migrate-production-garden-d1.yml` from this reviewed branch.

The required confirmation checkbox is a deliberate human gate. The workflow:
- checks out the selected workflow ref, not implicitly `main`;
- reruns tests/build and the isolated local migration chain;
- runs the read-only two-database preflight;
- verifies the exact target UUID;
- refuses to continue unless the garden D1 is still empty;
- applies migrations only to `plantcare-garden-data`;
- checks the complete migration ledger, required tables/columns, and safe trigger state;
- runs the final read-only verifier, including foreign-key checks.

Do not dispatch the workflow until the owner has confirmed the current phone backup is preserved and the workflow changes have passed CI. The workflow requires a Cloudflare API token with D1 edit access to the garden database and the account ID; a Global API Key is not required. Never place credentials in repository files or chat.

Exit criteria: the eight migrations are recorded in order; required garden schema and trigger are present; no unsafe legacy photo deletion triggers exist; both databases pass schema and foreign-key checks.

### Stage 4 — Worker deployment

After Stage 3 passes:
- run the separate manually gated production Worker deployment workflow;
- confirm it targets the same reviewed Worker and keeps `AUTH_DB` and `DB` bindings unchanged;
- verify the live `/api/health` response reports `schemaReady: true`, complete ledger, no pending migrations, no ledger conflicts, no missing columns/tables/triggers, and no unsafe triggers;
- verify the deployed build marker/commit corresponds to the reviewed branch build.

Do not change the Vercel API rewrite or database bindings as part of this stage.

Exit criteria: live Worker health is green and the auth session endpoint remains healthy on both devices.

### Stage 5 — account identity and local backup gate

Before enabling garden sync:
- create and retain a fresh full PlantCare JSON backup from the phone after the backup v4 implementation is deployed;
- retain the previous backup too; do not overwrite it;
- compare the authenticated account on phone and desktop using the same stable account identity, not only `userPresent: true`;
- ensure the app's `app_users.id` mapping matches the authenticated Better Auth user ID;
- confirm both devices still retain their local IndexedDB records and photo Blobs.

Do not use “replace all” as a cloud restore. It replaces local IndexedDB content, not the D1 database.

Exit criteria: backup is preserved, both devices are signed into the intended same account, and account ownership is confirmed.

### Stage 6 — controlled initial synchronization

- Start with one device and observe exact HTTP results for plant metadata and global notes.
- Confirm cloud plant rows are associated with the expected account.
- Confirm photo metadata references are accepted before photo Blob PUT operations.
- Verify photo PUT responses and byte lengths; then download representative photos from the other device.
- Only after the first device's data is confirmed in D1, allow the second device to pull.
- Preserve the 16 unreferenced local photo records in the phone IndexedDB until their role is reconciled; the v5 backup and normal active-gallery sync intentionally omit them. Do not bulk-delete them based only on diagnostics.
- Verify watering history, notes, deleted plants, gallery order, photo tombstones, and global care notes.
- Check retries after temporary failure and ensure no duplicate records or data loss.

Exit criteria: phone and desktop show the same plants, watering data, notes, and galleries; representative photos download correctly; no missing references, wrong-owner rows, or unexplained count differences remain.

### Stage 7 — post-sync verification and monitoring

- Re-run the read-only diagnostics on both devices.
- Compare account identity, Worker build, schema readiness, and local record/photo counts.
- Verify aggregate D1 counts by account without exposing personal plant content.
- Confirm a small controlled edit on one device appears on the other.
- Confirm a photo deletion creates a tombstone and does not physically delete the Blob immediately.
- Keep the old auth database unchanged and retain the backups.

Exit criteria: bidirectional sync works consistently and no background retry loop is observed.

### Stage 8 — closeout

- Record the final branch commit, CI run, migration ledger, Worker build, and verification results.
- Keep the old backups and diagnostic evidence.
- Do not delete old branches, backups, or databases until the recovery is stable and the owner explicitly approves cleanup.

## Current implementation status

- [x] Confirmed production binding names and database IDs from the dashboard.
- [x] Confirmed the garden database currently contains only `_cf_KV`.
- [x] Audited the eight migration files and identified the destructive 0002 behavior and 0005/0006 dependency.
- [x] Added an isolated local tombstone integration check.
- [x] Added an AUTH_DB + empty-garden read-only preflight before remote migrations.
- [x] Changed migration workflow checkout to the selected workflow ref.
- [x] Added foreign-key checks to the final two-database verifier.
- [ ] Run CI and confirm all new checks pass.
- [ ] Complete Stage 2 read-only preflight with the dedicated D1 token.
- [ ] Obtain explicit owner confirmation before production migrations.
- [ ] Apply production garden migrations.
- [ ] Deploy Worker after schema verification.
- [ ] Verify account identity and perform controlled sync.
- [ ] Complete cross-device and photo integrity checks.

No production migration, production data write, Worker deployment, or PR merge is authorized by this runbook.
