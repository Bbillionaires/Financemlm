# Deployment

Use this for **staging with made-up data**. Production needs all eight launch gates. Nothing has been deployed yet.

## Railway

Use a separate Railway project, database, buckets and secrets for each environment.

1. Create a project and add PostgreSQL 16 with daily backups.
2. Add a service named **web** from this repository. It reads `railway.json`, which runs migrations and reference data before each release and checks `/api/health`.
3. Add a second service named **worker** from the same repository. Set its config file to `/railway.worker.json`. Give it no public address.
4. Add a **clamav** service from the image `clamav/clamav`, private network only.
5. Give web and worker the same variables, below.
6. Add the domain through Cloudflare. Follow [INTEGRATIONS.md](INTEGRATIONS.md).
7. Set spending alerts in Railway and AWS. Alerts do not stop spending.

## Variables

`.env.example` lists them all. The app refuses to start if a deployed environment is unsafe. Staging needs at least:

| Variable | Staging value |
|---|---|
| `APP_ENV`, `APP_MODE` | `staging`, `sandbox` |
| `APP_URL` | The `https://` address |
| `DATABASE_URL` | Railway's private reference |
| `BETTER_AUTH_SECRET`, `SIGNING_SECRET` | Two different values from `openssl rand -base64 32` |
| `REQUIRE_STAFF_MFA` | `true` |
| `CLIENT_IP_HEADER` | `cf-connecting-ip` behind Cloudflare |
| `STORAGE_PROVIDER`, `S3_*` | `s3` and the staging buckets |
| `SCANNER_PROVIDER`, `CLAMAV_HOST` | `clamav` and its private host name |

## First administrator

Staging can load the demo accounts: set `SEED_PASSWORD` to a long value and run `npm run db:seed` once. They have no two-step sign-in yet, so each staff member must set it up at first sign-in.

Production never loads demo accounts. The first superadmin registers as a customer and confirms their email. Then someone with database access runs:

```sql
INSERT INTO "RoleAssignment" ("id", "userId", "role") SELECT gen_random_uuid(), "id", 'SUPERADMIN' FROM "User" WHERE "email" = 'person@example.com' AND "emailVerified";
```

After that, roles are given in **Settings**. Each person needs someone else to change their roles.

## Release and roll back

- CI must pass. Railway deploys the merged branch.
- Migrations only move forward. Make changes in two steps (add, then remove later) so that the previous version still works.
- To roll back, redeploy the previous version in Railway. Restore a database backup only if data is damaged.
