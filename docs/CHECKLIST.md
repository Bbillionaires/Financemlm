# Implementation checklist

[x] built and tested here · [~] partly done, or never tested against the real service · [ ] not started

## Phases

**1. Foundation**
- [x] Next.js app, 74-table schema, migrations, demo data, placeholder brand
- [x] Sign-in with confirmed email, two-step sign-in, password reset, rate limits
- [x] Separate roles for finance, intake, compliance, support and superadmin

**2. Members and customers**
- [x] A page and QR code for each member; signed referral credit that survives submission
- [x] Sponsor line without loops, two-person sponsor changes, team page
- [x] Customer portal, 18 funding types, forms and checklists built from versioned data
- [x] Representatives, consent history, data export and deletion
- [ ] Member photo, custom domains, white label

**3. Documents**
- [x] Several files at once, versions, reuse across applications, requests, reminders, review
- [x] Files checked by content, locked until scanned, opened only through checked and logged links
- [x] ClamAV and S3-compatible storage (Railway buckets), checked on staging with a clean file, a restricted file and the EICAR test virus
- [~] AWS S3 with KMS, and SES email: written, tested only with stand-ins
- [ ] Text extraction, multipart upload, watermark

**4. Partner routing**
- [x] Consent for each partner, fixed document package, duplicate and lender-overlap checks
- [x] By-hand workflow for David Allen Capital; mock API partner; retries and idempotency
- [ ] Real partner APIs (none is authorized)

**5. Finance**
- [x] Combined commission plan: 10% free start, higher rates by results or paid package, "Your rate" for members
- [x] Members can end their membership. Small final balances open on day 90 with a day 180 deadline
- [x] Versioned plans, simulator, balanced append-only journal, blocked-margin queue
- [x] CSV and Excel statement import, clearing, reversal, disputes, member statements
- [x] Two-person payouts, CSV for the bank, bank confirmation
- [ ] Automatic bank payouts and tax-form collection

**6. Memberships**
- [x] Demo checkout, plan changes, cancellation, refunds, failed payments, chargebacks
- [~] Square: tested on staging with a Square sandbox account, December 2026: checkout page, payment, plan start, 20% rate, payment record and cancellation. Square's sandbox does not create the subscription after a hosted checkout, so that one step was done through its API. Renewals, failed charges, refunds, disputes and plan changes are tested only with stand-ins
- [ ] Square: one real $1 subscription before launch, then canceled so it does not renew. The owner chose not to refund it, so refunds stay untested with Square itself. Needs a $1 test plan, production keys and the processor launch gate. Square staff recommend a real purchase because the sandbox cannot run the whole flow
- [~] PayPal: written, tested only with stand-ins, never with a sandbox account
- [ ] Find out why `finance.test.ts` was once reported as failed (25 December 2026) while all 151 tests passed. The message was not kept, and four reruns were clean

**7. Administration**
- [x] All administrator pages, filters, exports without personal details, audit log
- [x] State approvals, launch gates, integration health
- [x] Security tests, CI on GitHub, container image, deployment guide, restore script
- [x] Staging on Railway with made-up data. Checked from outside: sign-in, uploads, scans, private links, forced two-step sign-in, rate limits
- [ ] The full journey on staging, email from staging, database backups there
- [ ] Error tracking, outside security test, screen-reader test

## Acceptance criteria

| Criterion | Proof |
|---|---|
| Two members, separate pages, no access to each other's customers | `members-crm.test.ts`, `journey.spec.ts` |
| Referral credit survives submission | `members-crm.test.ts`, `journey.spec.ts` |
| Six PDFs, a seventh on request, reused on a second application without copies | `documents.test.ts` |
| Unauthorized links refused | `documents.test.ts`, `security.spec.ts` |
| Quarantined files cannot be opened | `documents.test.ts` |
| By-hand submission stores the outside reference, hidden from members | `routing.test.ts`, `journey.spec.ts` |
| Two destinations stay separate | `routing.test.ts` |
| Statement import removes duplicates | `finance.test.ts` |
| Sample math matches section 5 | `engine.test.ts` |
| Low margin and mortgage payouts blocked | `engine.test.ts`, `finance.test.ts` |
| Replayed webhooks never repeat a journal entry | `billing.test.ts` |
| Paid status needs confirmation from the server | `billing.test.ts`, `account.spec.ts` |
| Cancellation stops renewal and keeps earned pay | `billing.test.ts`, `finance.test.ts` |
| Disabled partners never receive anything | `routing.test.ts` |
| No real charges or payouts in tests | Sandbox mode refuses production processors: `forms-env-crypto.test.ts` |
| Secrets come from the environment, with separate staging data | `env.ts` checks at start. Staging has its own database, buckets and secrets |

## Launch gates

All eight are open: legal entity and brand, state and product permissions, lawful compensation, partner permissions, processor acceptance, contracts and notices, security test and restore, payout and accounting controls. **This is not ready for launch.**
