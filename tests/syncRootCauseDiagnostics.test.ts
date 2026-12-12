import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("sync logs every gate that can prevent cloud synchronization", () => {
  const source = readFileSync("src/features/garden/hooks/useGardenAutoSync.ts", "utf8");
  for (const event of [
    "orchestrator.gate-open",
    "orchestrator.gate-closed",
    "orchestrator.push-blocked",
    "orchestrator.initialization-waiting",
    "account.ownership-check.started",
    "account.ownership-check.completed",
    "account.ownership-check-failed",
    "account.sync-ready",
    "orchestrator.push-follow-up-deferred",
  ]) assert.ok(source.includes(event), `missing diagnostic event: ${event}`);
});

test("frontend checks the exact deployed Worker build and D1 health before sync", () => {
  const client = readFileSync("src/features/garden/sync/syncRepository.ts", "utf8");
  const worker = readFileSync("worker/index.ts", "utf8");
  assert.match(client, /\/health/);
  assert.match(client, /manual-sync-rate-limit-primary-photo-v1/);
  assert.match(client, /worker\.runtime-version-mismatch/);
  assert.match(worker, /url\.pathname === "\/api\/health"/);
  assert.match(worker, /manual-sync-rate-limit-primary-photo-v1/);
  assert.match(worker, /database: true/);
  assert.match(worker, /pendingMigrations: schema.pendingMigrations/);
  assert.match(worker, /appliedMigrations: schema.appliedMigrations/);
});

test("photo sync reports membership diagnosis and binary upload/download outcomes", () => {
  const api = readFileSync("src/features/garden/sync/photos/photoSyncApi.ts", "utf8");
  const sync = readFileSync("src/features/garden/sync/photos/syncPhotos.ts", "utf8");
  for (const event of [
    "photo.diagnostics.request-started",
    "photo.diagnostics.request-completed",
    "photo.diagnostics.request-failed",
    "photo.upload.rejected",
    "photo.upload.completed",
    "photo.download.not-found",
    "photo.download.rejected",
    "photo.download.completed",
  ]) assert.ok(api.includes(event), `missing photo API event: ${event}`);
  for (const event of [
    "photo.upload-batch.started",
    "photo.upload-batch.failed",
    "photo.download-batch.started",
    "photo.download-batch.failed",
    "photo.local-integrity-check.failed",
  ]) assert.ok(sync.includes(event), `missing photo pipeline event: ${event}`);
});

test("diagnostics do not include email, auth credentials or binary contents", () => {
  const logger = readFileSync("src/features/garden/sync/syncLogger.ts", "utf8");
  assert.match(logger, /Never pass plant names, email addresses, auth headers, photo blobs or tokens/);
  assert.doesNotMatch(logger, /localStorage\.getItem\(["'](?:token|password|email)/i);
});


test("sync is fail-closed when the deployed Worker or D1 schema is not verified", () => {
  const client = readFileSync("src/features/garden/sync/syncRepository.ts", "utf8");
  const worker = readFileSync("worker/index.ts", "utf8");
  const mobileUi = readFileSync("src/features/backup/components/DataSheet.tsx", "utf8");
  assert.match(client, /schemaReady = record\.schemaReady === true/);
  assert.match(client, /apiRateLimitConfigured = record\.apiRateLimitConfigured === true/);
  assert.match(client, /api-rate-limit-unavailable/);
  assert.match(client, /throw new Error\(/);
  assert.match(client, /database-schema-incomplete/);
  assert.match(worker, /inspectD1Schema\(env\.DB\)/);
  assert.match(worker, /missingColumns: schema\.missingColumns/);
  assert.match(worker, /migrationLedgerAvailable: schema\.migrationLedgerAvailable/);
  assert.match(mobileUi, /photo\.local-indexeddb-diagnostics\.completed/);
  assert.match(mobileUi, /Скопировать технический отчёт/);
});

test("auth session is rechecked when a mounted app returns to the foreground", () => {
  const source = readFileSync("src/features/auth/hooks/useAuth.ts", "utf8");
  const repository = readFileSync("src/features/auth/repository/authRepository.ts", "utf8");
  assert.match(repository, /credentials: "include"/);
  assert.match(repository, /auth\.session-fetch\.completed/);
  assert.match(repository, /no-active-session/);
  assert.match(source, /sessionState: current\.user && current\.session \? "authenticated" : "no-active-session"/);
  assert.match(source, /addEventListener\("focus", recheckSession\)/);
  assert.match(source, /addEventListener\("pageshow", recheckSession\)/);
  assert.match(source, /addEventListener\("visibilitychange", recheckSession\)/);
});


test("technical diagnostics independently inspect auth, Worker/D1 and local IndexedDB without writes", () => {
  const source = readFileSync("src/features/backup/components/SystemDiagnosticsCard.tsx", "utf8");
  assert.match(source, /\/api\/health/);
  assert.match(source, /\/api\/auth\/get-session/);
  assert.match(source, /db\.transaction\(requiredStores, "readonly"\)/);
  assert.match(source, /objectStore\("plants"\)\.getAll\(\)/);
  assert.match(source, /objectStore\("photos"\)\.getAll\(\)/);
  assert.match(source, /Скопировать полный отчёт/);
  assert.match(source, /credentials: "include"/);
  assert.match(source, /cache: "no-store"/);
  assert.doesNotMatch(source, /method: "POST"|method: "PUT"|method: "DELETE"|syncNow|syncGarden/);
});

test("auth and Worker responses expose no-store cache policy and deployed build marker", () => {
  const worker = readFileSync("worker/index.ts", "utf8");
  const vercel = JSON.parse(readFileSync("vercel.json", "utf8"));
  assert.match(worker, /X-PlantCare-Worker-Build/);
  assert.match(worker, /private, no-store, no-cache/);
  assert.match(worker, /auth_handler_failed/);
  assert.match(worker, /authMissingColumns: authSchema\.missingColumns/);
  assert.match(worker, /manual-sync-rate-limit-primary-photo-v1/);
  const apiHeaders = vercel.headers.find((entry: { source: string }) => entry.source === "/api/:path*");
  assert.ok(apiHeaders);
  assert.ok(apiHeaders.headers.some((header: { key: string; value: string }) => header.key === "Cache-Control" && header.value.includes("no-store")));
  assert.ok(apiHeaders.headers.some((header: { key: string; value: string }) => header.key === "Vercel-CDN-Cache-Control" && header.value === "no-store"));
});


test("Worker independently blocks plant and photo writes when the D1 schema is incomplete", () => {
  const source = readFileSync("worker/index.ts", "utf8");
  assert.match(source, /async function requireReadyD1Schema/);
  assert.match(source, /code: "schema_migration_required"/);
  assert.match(source, /diagnosticStage: "sync-schema-guard"/);
  const guardedRoutes = source.match(/const schemaBlock = await requireReadyD1Schema\(request, env\)/g) ?? [];
  assert.equal(guardedRoutes.length, 4, "photo, global-note, plant GET and plant POST routes must all enforce the server-side schema guard");
  assert.match(source, /manual-sync-rate-limit-primary-photo-v1/);
});


test("manual production Worker deployment requires both D1 schemas to be ready", () => {
  const workflow = readFileSync(".github/workflows/deploy-production-worker.yml", "utf8");
  assert.match(workflow, /manual-sync-rate-limit-primary-photo-v1/);
  assert.match(workflow, /result\.apiRateLimitConfigured !== true/);
  assert.match(workflow, /result\.schemaReady !== true \|\| result\.appSchemaReady !== true \|\| result\.authSchemaReady !== true/);
  assert.match(workflow, /one or both D1 schemas or the app migration ledger are incomplete/);
  assert.match(workflow, /result\.migrationLedgerAvailable !== true/);
  assert.match(workflow, /result\.pendingMigrations\.length !== 0/);
  assert.match(workflow, /result\.migrationLedgerConflicts\.length !== 0/);
  assert.match(workflow, /result\.migrationExecutionBlocked !== false/);
  assert.match(workflow, /do not import data or enable (?:user )?sync/i);
});

test("production Worker deployment performs a read-only two-D1 preflight before deploy", () => {
  const workflow = readFileSync(".github/workflows/deploy-production-worker.yml", "utf8");
  const verifier = readFileSync("scripts/verify-production-d1-preflight.mjs", "utf8");
  const preflightIndex = workflow.indexOf("scripts/verify-production-d1-preflight.mjs");
  const deployIndex = workflow.indexOf("npx wrangler deploy --config worker/wrangler.toml");
  assert.ok(preflightIndex >= 0 && deployIndex > preflightIndex);
  assert.match(workflow, /CLOUDFLARE_D1_API_TOKEN/);
  assert.match(verifier, /SELECT name FROM d1_migrations ORDER BY id/);
  assert.match(verifier, /pragma_table_info/);
  assert.match(verifier, /requiredAuthColumns/);
  assert.match(verifier, /mark_removed_plant_photos/);
  assert.match(verifier, /cleanup_replaced_plant_photo/);
  assert.doesNotMatch(verifier, /INSERT INTO|UPDATE |DELETE FROM|DROP TABLE|migrations apply/i);
});


test("CI validates the full Wrangler migration sequence only against local D1", () => {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  assert.match(workflow, /wrangler d1 migrations apply plantcare-garden-data --local/);
  assert.match(workflow, /wrangler d1 migrations list plantcare-garden-data --local/);
  // plantcare-db is AUTH_DB and must never receive the garden migration chain.
  assert.doesNotMatch(workflow, /wrangler d1 migrations (?:apply|list) plantcare-db/);
  assert.doesNotMatch(workflow, /wrangler d1 migrations (?:apply|list) plantcare-garden-data --remote/);
});


test("remote garden migration workflow is manually gated, identity-pinned, and fail-closed", () => {
  const workflow = readFileSync(".github/workflows/migrate-production-garden-d1.yml", "utf8");
  assert.match(workflow, /confirm_remote_migrations:[\s\S]*required: true[\s\S]*default: false[\s\S]*type: boolean/);
  assert.match(workflow, /CLOUDFLARE_D1_API_TOKEN/);
  assert.match(workflow, /database_name = "plantcare-garden-data"/);
  assert.match(workflow, /database_id = "4b4c5813-7736-4924-98fa-965912eb6319"/);
  assert.match(workflow, /database_name = "plantcare-db"/);
  assert.match(workflow, /database_id = "55937f6a-40ff-4cc9-bb5d-1ae53031e289"/);
  assert.match(workflow, /exactly the Cloudflare system table _cf_KV exists/);
  assert.match(workflow, /migrations apply plantcare-garden-data --remote/);
  assert.match(workflow, /SELECT name FROM d1_migrations ORDER BY id/);
  assert.doesNotMatch(workflow, /migrations apply plantcare-db --remote/);
});


test("a populated local garden without an owner marker requires explicit account confirmation", () => {
  const hook = readFileSync("src/features/garden/hooks/useGardenAutoSync.ts", "utf8");
  const app = readFileSync("src/app/App.tsx", "utf8");
  const overlays = readFileSync("src/app/AppOverlays.tsx", "utf8");
  const safeLogout = readFileSync("src/app/safeLogout.ts", "utf8");
  const sheet = readFileSync("src/features/backup/components/DataSheet.tsx", "utf8");
  assert.match(hook, /account\.ownership-confirmation-required/);
  assert.match(hook, /getAllPlantRecords\(\)/);
  assert.match(hook, /getAllPlantPhotos\(\)/);
  assert.match(hook, /confirmAccountOwnership/);
  assert.match(hook, /authenticated-account-changed-before-confirmation/);
  assert.match(app, /if \(accountOwnershipNeedsConfirmation \|\| accountMismatch\) \{\s*setDataSheetOpen\(true\)/);
  assert.match(overlays, /onConfirmAccountOwnership=\{confirmAccountOwnership\}/);
  assert.match(overlays, /preserveLocalData: accountMismatch \|\| accountOwnershipNeedsConfirmation/);
  assert.match(safeLogout, /if \(!preserveLocalData\) \{/);
  assert.match(sheet, /Это мой сад — привязать к аккаунту/);
  assert.match(sheet, /растения и фотографии останутся на устройстве/);
  assert.match(sheet, /До подтверждения синхронизация заблокирована/);
});

test("overlapping sync triggers share one operation and cannot create an unbounded retry loop", () => {
  const source = readFileSync("src/features/garden/hooks/useGardenAutoSync.ts", "utf8");
  assert.ok(source.includes("activeOperationPromiseRef = useRef<Promise<AutoSyncResult> | null>(null)"));
  assert.ok(source.includes("return activeOperationPromiseRef.current"));
  assert.ok(source.includes("activeOperationPromiseRef.current = syncPromise"));
  assert.ok(source.includes("const maxPassesPerRun = 2"));
  assert.ok(source.includes("pass < maxPassesPerRun"));
  assert.ok(source.includes("orchestrator.push-follow-up-deferred"));
  assert.equal(source.includes("setInterval("), false);
  assert.equal(source.includes('addEventListener("focus"'), false);
});

test("backup import is not reported complete until plants, photo Blobs, and global notes are cloud-confirmed", () => {
  const overlays = readFileSync("src/app/AppOverlays.tsx", "utf8");
  const notes = readFileSync("src/app/components/GlobalNotesScreen.tsx", "utf8");
  const photos = readFileSync("src/features/garden/sync/syncGarden.ts", "utf8");
  assert.match(overlays, /await globalCareNotes\.syncCloud\(\)/);
  assert.match(overlays, /const cloudSync = await syncNow\(\)/);
  assert.match(overlays, /if \(!cloudSync\.ok\)/);
  assert.match(notes, /return \{ notes, ready, error, addNote, updateNote, deleteNote, replaceNotes, clearLocalNotes, syncCloud \}/);
  assert.match(photos, /await syncPhotos\(\s*confirmedPlants\s*,?\s*\)/);
  assert.match(photos, /findUnconfirmedPhotoReferences/);
});

test("production garden migration validates both D1 databases before remote writes and tests photo tombstones locally", () => {
  const workflow = readFileSync(".github/workflows/migrate-production-garden-d1.yml", "utf8");
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  const preflight = readFileSync("scripts/verify-production-d1-preflight.mjs", "utf8");
  const tombstoneCheck = readFileSync("scripts/verify-photo-tombstone-migration.mjs", "utf8");
  const localApply = workflow.indexOf("migrations apply plantcare-garden-data --local");
  const localBehaviorCheck = workflow.indexOf("verify-photo-tombstone-migration.mjs --local");
  const remotePreflight = workflow.indexOf("verify-production-d1-preflight.mjs --allow-empty-garden");
  const remoteApply = workflow.indexOf("migrations apply plantcare-garden-data --remote");
  assert.ok(localApply >= 0 && localBehaviorCheck > localApply);
  assert.match(ci, /verify-photo-tombstone-migration\.mjs --local/);
  assert.match(ci, /node --check scripts\/verify-photo-tombstone-migration\.mjs/);
  assert.ok(remotePreflight >= 0 && remoteApply > remotePreflight);
  assert.match(workflow, /ref: \$\{\{ github\.ref \}\}/);
  assert.match(preflight, /requiredAuthColumns/);
  assert.match(preflight, /Authentication D1 unexpectedly contains garden tables/);
  assert.match(preflight, /gardenIsEmpty/);
  assert.match(tombstoneCheck, /const mode = "--local"/);
  assert.match(tombstoneCheck, /mark_removed_plant_photos/);
  assert.match(tombstoneCheck, /rows\[0\]\.deleted_at/);
  assert.match(tombstoneCheck, /rows\[0\]\.blob_bytes/);
  assert.doesNotMatch(tombstoneCheck, /"--remote"/);
});
