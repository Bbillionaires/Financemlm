# Monthly cost estimate

An estimate for a small staging or pilot site, not a quote. Prices were read from each provider's public pricing page in December 2026. Sizes are guesses until real use is measured.

| Item | Assumption | Per month |
|---|---|---|
| Railway plan | Pro, includes $20 of use | $20 |
| Railway use beyond that | Memory at $10 per GB: website 0.5 GB, worker 0.3 GB, database 0.3 GB, ClamAV 1.5 to 3 GB; processor time about $5 | $11 to $26 |
| AWS KMS | Two keys at $1 | $2 |
| AWS S3 | Under 20 GB | About $1 |
| AWS SES | 10,000 emails at $0.10 to $0.16 per 1,000 | $1 to $2 |
| Cloudflare | Free plan, Turnstile included | $0 |
| **Total** | | **About $35 to $51** |

This is within or below the $45 to $60 target. Payment fees, legal review, a security test and a domain are extra.

## Staging now

Staging runs on the Hobby plan ($5, including $5 of use) and Railway buckets, so it needs no AWS account. In its first hour it used about 1.8 GB of memory, 1.1 GB of it for ClamAV. At $10 per GB that is about **$18 a month plus a few dollars of processor time**. The plan's included use is shared with the workspace's other projects.

## Notes

- **ClamAV costs the most to run**, because it keeps its virus list in memory.
- Set a spending alert in Railway and a budget alert in AWS. They warn, but do not stop spending.
- Add an S3 lifecycle rule that removes unfinished uploads and old object versions after 30 days.
