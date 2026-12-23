# Funding referral marketplace

A marketplace where members refer customers, customers apply for funding once, staff prepare each file, and approved partners decide. It also tracks partner fees, member commissions and payouts.

**Status: working sandbox. It is not ready for launch.** Nothing here submits a real application, charges a card or moves money. Live mode stays blocked until all eight launch gates are signed. The name, prices, commission rates and legal texts are placeholders.

| Site | For | What it does |
|---|---|---|
| `/` and `/m/{member}` | Everyone | Funding types, membership information, a page for each member |
| `/client` | Customers | Apply, upload documents, agree to each partner, privacy requests |
| `/member` | Referring members | Page and QR code, referral progress, commissions, team, software plan |
| `/admin` | Staff, by role | Preparation, submissions, reconciliation, payouts, compliance, settings, audit |

## Run it

You need Node 22 or later and PostgreSQL 16.

```bash
createuser app --createdb --pwprompt      # the example settings expect the password "app"
createdb marketplace_dev --owner app
cp .env.example .env                      # set BETTER_AUTH_SECRET, SIGNING_SECRET, SEED_PASSWORD; REQUIRE_STAFF_MFA=false for the demo
npm install
npm run db:deploy && npm run db:seed
npm run dev                               # http://localhost:3000
npm run worker                            # second terminal: email, virus scans, reminders, retries
```

Sign in with the password from `SEED_PASSWORD` (if it is blank, the seed prints one):

| Account | Role |
|---|---|
| `client@demo.test` | Customer, referred by Priya Shah |
| `free@`, `basic@`, `pro@`, `agency@demo.test` | Members on each software plan |
| `admin@`, `finance@`, `intake@`, `compliance@`, `support@demo.test` | Staff |

No email is sent in development. Read it at `/dev/mailbox`.

## Check it

```bash
npm run check                             # lint, types, unit and integration tests, build
npm run test:e2e                          # browser tests, after a build
```

Integration tests need a PostgreSQL user that can create databases. They use only databases whose names start with `marketplace_test` or `marketplace_e2e`, and rebuild them each time.

## Documents

- [Checklist](docs/CHECKLIST.md): what is done, partly done and not done
- [Decisions](docs/DECISIONS.md): provisional choices that the owner must confirm
- [Architecture](docs/ARCHITECTURE.md) and [database diagram](docs/ERD.md)
- [Integrations](docs/INTEGRATIONS.md), [deployment](docs/DEPLOYMENT.md), [runbook](docs/RUNBOOK.md), [costs](docs/COSTS.md)
- [Manual tests](docs/MANUAL_TESTS.md)
