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

A successful Vercel deployment alone does not confirm that the Worker was deployed. Routine pushes intentionally leave the production Worker unchanged.
