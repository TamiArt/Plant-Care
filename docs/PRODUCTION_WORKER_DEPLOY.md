# Production Cloudflare Worker deployment

PlantCare has two independent production deployments:

- Vercel serves the frontend.
- Cloudflare Workers Builds publishes Worker `plantcare-api` from the GitHub repository's `main` branch and connects it to the existing D1 database `plantcare-db`.

## Routine development

1. Changes are reviewed in a pull request.
2. After the pull request is merged into `main`, Vercel builds the frontend.
3. Cloudflare Workers Builds detects the update to the configured production branch `main` and runs:
   `npx wrangler deploy --config worker/wrangler.toml`.
4. No `CLOUDFLARE_API_TOKEN` or `CLOUDFLARE_ACCOUNT_ID` GitHub secret is required for this Cloudflare-managed Git integration.

A successful frontend deployment alone does not confirm Worker deployment. Verify the Worker health endpoint after the Cloudflare build finishes:
`https://plantcare-api.plantcare-tami.workers.dev/api/health`.

The expected build marker is `phone-sync-migration-guard-v4`. The response also reports `schemaReady`, missing required columns, and missing/unsafe photo tombstone triggers.

## Legacy manual GitHub Actions workflow

The **Deploy production Cloudflare Worker** GitHub Actions workflow remains available as a separate, manually dispatched fallback. It is not required for the normal Cloudflare Workers Builds flow. If deliberately used, it requires:

- `CLOUDFLARE_API_TOKEN` — a Cloudflare API token with permission to edit Workers Scripts for the PlantCare account.
- `CLOUDFLARE_ACCOUNT_ID` — the Cloudflare account ID that owns the Worker.

Do not add these secrets merely to make routine CI green or to enable the Cloudflare-managed Git integration.

## D1 schema and data safety

The Worker deploy command publishes code only. It does **not** run `wrangler d1 migrations apply` and does not alter plant, photo, account, or Blob records.

The Worker health endpoint performs a read-only check of required Better Auth tables, required columns in `app_users`, `plants`, and `plant_photos`, and checks that the photo tombstone trigger `mark_removed_plant_photos` exists while legacy hard-delete triggers are absent. If required schema elements are missing, the frontend stops synchronization before uploading or merging garden data.

This check does not repair or migrate the database. Review and apply the existing SQL migrations to the existing `plantcare-db` database only through a separately confirmed migration process with an appropriate backup/rollback plan. In particular, verify both `0004_*` migration files and the later photo tombstone migrations in the production migration history. Never apply migrations blindly as part of Worker deployment.
