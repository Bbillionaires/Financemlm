# Deployment

Use this for **staging with made-up data**. Production needs all eight launch gates.

## Railway

Staging runs in the Railway project `funding-marketplace-staging`, environment `staging`. Use a separate project, database, buckets and secrets for production.

| Service | Source | Settings |
|---|---|---|
| Postgres | Railway template | Private network |
| clamav | `clamav/clamav:stable` | No public address, 3 GB limit, `CLAMAV_NO_MILTERD=true`, `CLAMD_CONF_ConcurrentDatabaseReload=no`, `CLAMD_CONF_StreamMaxLength=110M` |
| web | This repository | Port 3000, health check `/api/health`, pre-deploy command below |
| worker | This repository | No public address. Start command `node --import tsx --conditions=react-server src/worker.ts` |
| files, files-restricted | Railway buckets | Private |

Pre-deploy command for **web** on staging:

```
sh -c "npm run db:deploy && npm run db:seed && npm run storage:setup"
```

Keep the `sh -c`: without it Railway runs only the first command and reports success. In production, use `db:seed -- --reference-only`.

`storage:setup` lets the site's own pages upload to the buckets. On AWS, set CORS by hand instead, because the app's key should not be able to change bucket settings.

Set these in Railway itself. Railway no longer accepts `railway.json` for new services.

To make another environment: create the services above, set the variables below, follow [INTEGRATIONS.md](INTEGRATIONS.md), add the domain through Cloudflare, turn on daily database backups, and set spending alerts. Alerts do not stop spending.

## Variables

`.env.example` lists them all. The app refuses to start if a deployed environment is unsafe. Staging needs at least:

| Variable | Staging value |
|---|---|
| `APP_ENV`, `APP_MODE` | `staging`, `sandbox` |
| `APP_URL` | The `https://` address |
| `DATABASE_URL` | Railway's private reference |
| `BETTER_AUTH_SECRET`, `SIGNING_SECRET` | Two different values from `openssl rand -base64 32` |
| `REQUIRE_STAFF_MFA` | `true` |
| `CLIENT_IP_HEADER` | `x-real-ip` on Railway alone, `cf-connecting-ip` behind Cloudflare |
| `STORAGE_PROVIDER`, `S3_*`, `AWS_*` | `s3`, with references to the buckets, such as `${{files.BUCKET}}`. The restricted bucket has its own key: `S3_RESTRICTED_ACCESS_KEY_ID` and its secret |
| `SCANNER_PROVIDER`, `CLAMAV_HOST` | `clamav` and its private host name |

## First administrator

Staging can load the demo accounts: set `SEED_PASSWORD` to a long random value before the first release. To change it later, change each account's password. They have no two-step sign-in yet, so each staff member must set it up at first sign-in.

Production never loads demo accounts. The first superadmin registers as a customer and confirms their email. Then someone with database access runs:

```sql
INSERT INTO "RoleAssignment" ("id", "userId", "role") SELECT gen_random_uuid(), "id", 'SUPERADMIN' FROM "User" WHERE "email" = 'person@example.com' AND "emailVerified";
```

After that, roles are given in **Settings**. Each person needs someone else to change their roles.

## Release and roll back

- Railway redeploys staging on every push to its branch. For production, turn on "Wait for CI".
- Migrations only move forward. Make changes in two steps (add, then remove later) so that the previous version still works.
- To roll back, redeploy the previous version in Railway. Restore a database backup only if data is damaged.
