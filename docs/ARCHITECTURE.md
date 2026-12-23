# Architecture

One Next.js application serves every portal. Business rules live in `src/server/*` services that take an
authenticated **actor** and enforce authorization themselves, so pages, server actions, route handlers and tests all
pass through the same checks. PostgreSQL is the source of truth; background work uses a durable outbox table.

```mermaid
flowchart LR
  visitor[Visitor / Customer] --> cf[Cloudflare: DNS, TLS, WAF, Turnstile]
  member[Member] --> cf
  staff[Staff + MFA] --> cf
  cf --> web[Next.js web service on Railway]
  web --> svc[Service layer<br/>authz, compliance, money rules]
  svc --> pg[(PostgreSQL)]
  svc -->|signed URLs| s3[(Private S3<br/>standard + restricted buckets)]
  worker[Outbox worker] --> pg
  worker --> clam[ClamAV]
  worker --> ses[AWS SES]
  worker --> s3
  square[Square sandbox] -->|signed webhooks| web
  paypal[PayPal sandbox] -->|verified webhooks| web
  staff -.->|manual assisted entry| dac[Partner portal, e.g. DAC]
```

## Application to payout

```mermaid
sequenceDiagram
  participant C as Customer
  participant A as Application service
  participant S as Staff
  participant F as Funding partner
  participant L as Ledger
  C->>A: Apply through /m/{slug}; attribution comes from a signed cookie
  A->>A: Compliance matrix (INTAKE) then freeze attribution + sponsor snapshot
  C->>A: Upload documents (quarantine, scan, review)
  S->>A: Prepare submission; matrix (PARTNER_SUBMISSION) + per-destination consent
  A->>A: Freeze document snapshot
  S->>F: Enter in the authorized portal, log external reference
  F-->>S: Status, funding, statement
  S->>L: Import statement (preview, dedupe, commit)
  L->>L: Clear receipt, run engine, post balanced journal or raise an exception
  S->>L: Approve entries, two-person payout approval, bank confirmation
```

## Layers

| Path | Responsibility |
|---|---|
| `src/lib` | Pure or infrastructural helpers: money, crypto, environment, Prisma client, CSV/XLSX |
| `src/server` | Services. Each exported function takes an `Actor` and authorizes it |
| `src/server/compensation/engine.ts` | Pure commission math, integer cents and basis points, no I/O |
| `src/app` | Public, `/client`, `/member`, `/admin` portals; webhooks, uploads, exports |
| `src/worker.ts` | Email, scans, reminders and retries; subscription checks; retention |

## Safety properties and where they are enforced

| Property | Enforcement |
|---|---|
| Journals and audit rows are append-only | PostgreSQL triggers |
| Every journal entry balances | Deferred PostgreSQL constraint trigger |
| No duplicate receipts, journals, webhooks | Unique idempotency keys |
| Total payouts never exceed eligible receipts | Engine margin check; failure goes to the exception queue |
| New state/product/partner combinations are closed | `evaluateCompliance` denies unless an approval matches |
| Live mode cannot be switched on by configuration alone | `assertModeAllowed` needs every launch gate signed |
| Members never see documents or partner account data | Member services select an explicit column list |
