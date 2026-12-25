# Decisions

## The owner must decide

Every value below is provisional. "Where" says where to change it.

| Question | Current choice | Where |
|---|---|---|
| Brand, legal entity, domain, colors | Neutral placeholder | Admin, Settings |
| Basic direct share: 20% or 25% | 20%. The 25% version is saved as a draft | Rules and simulator |
| Sponsor override: on the funded amount or on our fee | Our fee. The funded-amount version is a draft | Rules and simulator |
| Levels of sponsors that can be paid | One | Rules and simulator |
| Least we keep of each fee | 20% of the fee, plus any reserve | Rules and simulator |
| Commission model | **Combined plan**, chosen by the owner in December 2026. Free members start at 10%, then get 35% at $250,000 and 50% at $1,000,000 funded in 12 months. Basic, Professional and Agency pay 20%, 35% and 50%. The higher rate applies. Only paid packages earn a share of a recruit's deals | Rules and simulator |
| Funding levels for 35% and 50% | $250,000 and $1,000,000 are placeholders | Rules and simulator |
| Package prices | $29.99, $59.99 and $99.99, unpublished drafts | Memberships |
| How long a referral click counts | 30 days, and the last member's link wins | Settings |
| How long a customer stays credited to a member | 365 days | Settings |
| Smallest payout | $200, chosen by the owner in December 2026. Smaller balances carry over | Settings |
| Balance under $200 when a member leaves | Paid 90 to 180 days after they leave, chosen by the owner in December 2026. The app shows finance the dates. A person still makes the payment | Settings |
| Grace period after a failed payment | 7 days | Settings |
| Retention of deleted files that were part of a submission | 2,555 days (about 7 years) | Settings |
| Refund and cancellation policy | Cancel any time, access until the paid period ends; staff refund by hand | Agreements |
| States and products | Four commercial products in Florida, open with demonstration approvals only | Compliance |

## Counsel must decide

- The owner reports that counsel approved the model verbally (December 2026). Nothing about it has been entered in the app. Production still needs the written reference, with states and products, and the signed compensation launch gate.
- A plan where only a paid package sets the rate, or that pays for recruiting, cannot be approved for production here. The combined plan can, through the steps above. "Production-based ranks" is saved as an alternative.
- The member agreement and the membership page list these rates. The page follows the plan in use. The agreement is fixed text, so publish a new version whenever the rates, the $200 minimum payout or the 20% we keep change. Its wording is still a draft for counsel.
- All agreement, privacy and disclosure texts. The current ones are marked as drafts.
- Whether the owner's David Allen Capital account can receive files that come from other members.

## Design choices

| Choice | Reason |
|---|---|
| Rules live in one service layer that checks the person on every call | Pages, actions, downloads and tests cannot skip a check |
| Isolation is enforced in the application, not with PostgreSQL row policies | Prisma shares one database role through a pool. Row policies are a sensible second layer before launch |
| Balanced journal and append-only audit are enforced by the database | A code mistake cannot rewrite history |
| Commission terms, sponsor line and rates are frozen at submission | Later plan changes never alter earned pay |
| A blocked margin goes to an exception queue | The specification forbids quietly reducing people's pay |
| Payouts need two approvers, then a CSV and a bank confirmation | No payout service is connected, and bank numbers are never stored |
| Background jobs use a PostgreSQL table, not Redis | One less service to pay for. The specification allows this at first |
| Square uses its hosted checkout, not card fields on our page | Card data never touches this site |
| Browser sign-in calls go through our own actions | Adds bot checks, rate limits and safe messages. Direct sign-up calls are refused |

## Known limits

- **Dependency warnings.** `npm audit` reports four high-severity items. All come through Prisma's command-line tool (`effect`, `mysql2`), which this app uses only for migrations. The automatic fix installs a pre-release Prisma 8. Check again at each Prisma release.
- The website and worker have no error-tracking service. They write structured logs without personal details.
- Uploads are sent in one request, up to 100 MB. There is no multipart upload.
- The package that staff download is not watermarked.
