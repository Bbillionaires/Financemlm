# Runbook

## Each day

- **Admin, Overview:** risk flags, such as blocked commissions, disputes and jobs that gave up.
- **Admin, Integrations:** "Jobs waiting" should be close to zero. An old "oldest due" time means the worker has stopped.
- Point an uptime monitor at `/api/health`. It returns 503 if the database is unreachable.

## Problems

| Sign | Likely cause | What to do |
|---|---|---|
| Uploads stay at "Checking for viruses" | Worker or ClamAV is down | Restart it. Files stay locked until scanned; never bypass the scan |
| Jobs that gave up | A service was down for a long time | Fix the cause, then **Try again** in Integrations. Emails and partner submissions are not sent twice |
| No email arrives | SES problem, or the address bounced | Check the suppressed list in Integrations |
| "Payment events failed" is above zero | Bad webhook settings or a processor outage | Fix it, then resend from the processor's dashboard. Repeats are ignored. The worker also compares subscriptions every 15 minutes |
| A processor suspends the account | Their review | Set it to Suspended in Memberships. Never move the affected payments to another processor |
| A commission calculation is blocked | Low margin, banned product, or no approval | Read the reason in Commissions. Fix the cause and recalculate, or record that nothing is payable |
| A partner takes back a fee | Refund or default | **Reverse** the receipt in Reconcile. The system claws back from the member's next balance |
| Wrong payout batch | | Cancel it before it is paid. If the file was already sent, call the bank first |
| Everyone signed out | `BETTER_AUTH_SECRET` changed | Expected. People sign in again |

## Security incident

1. **Contain.** Remove the person's roles in Settings (this ends their sessions), or stop the web service. In the partner, product or compliance pages, disable what is affected.
2. **Keep evidence.** Export the audit log and take a database backup. Do not delete anything.
3. **Rotate** any secret that may have leaked, as below.
4. **Assess** with counsel. The FTC Safeguards Rule and state laws set short deadlines for notice.
5. **Write down** what happened and what changes.

## Rotating secrets

| Secret | Effect |
|---|---|
| `BETTER_AUTH_SECRET` | Everyone signs in again. **Two-step sign-in secrets are encrypted with it**, so people who use two-step sign-in must be reset first |
| `SIGNING_SECRET` | Open upload links, document request links and referral cookies stop working |
| AWS, Square, PayPal, Turnstile | Create the new key, change it in the host, run **Check now**, then delete the old key |
| Database password | Change it in Railway, then restart both services |

To reset someone's two-step sign-in, confirm who they are by phone, then have a second person watch while you run:

```sql
DELETE FROM "TwoFactor" WHERE "userId" = '…'; UPDATE "User" SET "twoFactorEnabled" = false WHERE "id" = '…'; DELETE FROM "Session" WHERE "userId" = '…';
```

## Backups

- Keep daily encrypted backups for at least 30 days. Version the S3 buckets.
- Test a restore every quarter: `DATABASE_URL=… bash scripts/restore-check.sh`. It restores into a scratch database, compares every table and cleans up. It needs the PostgreSQL command-line tools.
- Files and database are backed up separately. After a real restore, look for documents whose files are missing.

## Regular reviews

| When | What |
|---|---|
| Monthly | Staff roles, partner accounts, `npm audit` |
| Quarterly | Restore test, state approvals about to expire, open launch gates |
| Yearly | Retention settings, agreements, outside security test |

## Privacy requests

**Customers, Privacy requests** shows open requests. Confirm who is asking. A deletion erases contact details, answers, messages and files. It keeps consents, submission history and money records without contact details. Legal holds and open applications block it. Copies already sent to a partner must be deleted by that partner, so contact them.
