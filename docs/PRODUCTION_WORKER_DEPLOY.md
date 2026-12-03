# Production Cloudflare Worker deployment

PlantCare has two independent production deployments:

- Vercel serves the frontend.
- Cloudflare Worker `plantcare-api` serves authentication, plant sync and photo APIs and is backed by the existing production D1 database `plantcare-db`.

The Cloudflare dashboard currently shows Wrangler-based manual deployments. To preserve that established process and avoid introducing a new credential requirement, routine GitHub pushes do **not** deploy the production Worker. The regular CI workflow validates the application independently.

## Routine development

1. Push or merge code as usual.
2. GitHub CI runs tests, type checks and the production frontend build.
3. The production Worker is left untouched. No Cloudflare API token is required for routine CI or Vercel frontend deployment.

## Intentional Worker deployment

The **Deploy production Cloudflare Worker** workflow is available through GitHub Actions → Deploy production Cloudflare Worker → Run workflow. It requires explicit confirmation and Cloudflare credentials:

- `CLOUDFLARE_API_TOKEN` — a Cloudflare API token with permission to edit Workers Scripts for the PlantCare account.
- `CLOUDFLARE_ACCOUNT_ID` — the Cloudflare account ID that owns the Worker.

These credentials are only needed if you choose GitHub Actions as the deployment mechanism. They are not needed by the running Worker, the mobile app, D1 binding, or routine CI. Do not add credentials merely to make routine CI green.

If no credentials are configured, do not run the manual deployment workflow. Continue using the existing Cloudflare Wrangler deployment process from the Cloudflare account that owns `plantcare-api`.

## Data safety

The Worker configuration binds `DB` to the existing D1 database `plantcare-db`. The deployment workflow runs Wrangler deploy only; it does not apply D1 migrations or modify plant, photo, or account records. Any future schema migration must be separately reviewed and include a backup/rollback plan.

## Verification

After an intentional deployment, verify the Worker health endpoint:
`https://plantcare-api.plantcare-tami.workers.dev/health`.

A successful Vercel deployment alone does not confirm that the Worker was deployed. Routine pushes intentionally leave the production Worker unchanged. The health response also reports `schemaReady` and any missing required D1 columns. The current expected build marker is `phone-sync-schema-health-v2`.


## Required D1 schema before enabling sync

The Worker checks the existing D1 schema before accepting a sync request. It verifies required columns in `app_users`, `plants`, and `plant_photos`, including gallery references, deletion tombstones, care preferences, and binary photo metadata. If columns are missing, the health endpoint reports their names and the frontend stops before uploading or merging any garden data.

This check is read-only. It does **not** run migrations. Review and apply the existing SQL migrations to the existing `plantcare-db` database only through the established, separately confirmed database migration process. In particular, verify the two `0004_*` migration files and the later photo tombstone migrations are present in the production migration history before retrying sync. Never apply migrations blindly as part of Worker deployment.
