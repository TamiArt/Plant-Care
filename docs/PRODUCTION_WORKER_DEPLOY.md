# Production Cloudflare Worker deployment

PlantCare has two independent production deployments:

- Vercel serves the frontend.
- Cloudflare Worker `plantcare-api` serves authentication, plant sync and photo APIs and is backed by the production D1 database.

A successful Vercel deployment does not deploy the Worker. The repository workflow now deploys the Worker automatically after changes are merged into `main`, provided the two Cloudflare GitHub secrets below are configured. If they are absent, application validation still completes. The Worker deployment job reports the missing credential explicitly and does not modify production; it must not be reported as a successful deployment.

## One-time GitHub configuration

Only the production deployment job needs Cloudflare credentials. The validation job runs tests, type checks, build, and local Worker checks without Cloudflare credentials. Add these GitHub Actions secrets to the `production` environment (or repository secrets if that is the existing setup):

- `CLOUDFLARE_API_TOKEN` — a Cloudflare API token with permission to edit Workers Scripts for the PlantCare account.
- `CLOUDFLARE_ACCOUNT_ID` — the Cloudflare account ID that owns the Worker.

Do not put `BETTER_AUTH_SECRET` in GitHub or rotate it as part of a routine Worker deployment. The existing Worker secret remains configured in Cloudflare.

## Deploy

1. Merge the reviewed changes into `main`.
2. The **Deploy production Cloudflare Worker** workflow starts automatically after the merge and validates tests, production build and Wrangler dry-run before deployment.
3. Wait for the production `/health` check to confirm the expected Worker build marker.
4. For an intentional manual redeploy, open GitHub Actions → **Deploy production Cloudflare Worker** → **Run workflow** and explicitly enable `confirm_production_deploy`.

The workflow deploys only the Worker code from `main`. It does not apply D1 migrations or modify photo rows. If a future change needs a schema migration, it must include a separately reviewed, explicitly ordered migration step and a backup/rollback plan before production rollout.

## Verification

The workflow checks `https://plantcare-api.plantcare-tami.workers.dev/health` and requires `ok`, `database` and the expected `workerBuild` marker (`cross-device-refresh-v2`) to match. This verifies that the new Worker code, not merely an older healthy Worker, is serving requests.

After a successful deployment, the frontend's authenticated **Мои данные → Проверить связи фотографий** action can inspect the signed-in account's active photo references. The diagnostics are read-only and do not repair, delete or reassign photos.
