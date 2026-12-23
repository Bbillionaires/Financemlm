# Integration setup

**Only ClamAV and S3-compatible storage (Railway buckets) have been tested against the real service**, on staging. Everything else has been tested only with local stand-ins. Do each step in a sandbox or staging account first, then use **Admin, Integrations, Check now**. Put every secret in the host's environment settings, never in the repository, the database or chat.

## AWS S3 (files)

- [ ] Create two private buckets per environment: one standard, one restricted (case and medical files)
- [ ] Turn on Block Public Access and default KMS encryption; refuse requests without TLS
- [ ] Give the app a user limited to `s3:GetObject`, `s3:PutObject` and `s3:DeleteObject` on those buckets, plus the KMS key
- [ ] Allow `PUT` from the site's address in CORS, with the headers `content-type` and `x-amz-server-side-encryption` (and `x-amz-server-side-encryption-aws-kms-key-id` with KMS)
- [ ] Set `STORAGE_PROVIDER=s3`, `S3_BUCKET`, `S3_RESTRICTED_BUCKET`, `S3_REGION`, `S3_KMS_KEY_ID`, and the AWS keys
- [ ] Upload, open and delete a test file

## ClamAV (virus scan)

- [ ] Run `clamav/clamav` on the private network, with at least 3 GB of memory
- [ ] Set `SCANNER_PROVIDER=clamav`, `CLAMAV_HOST`, `CLAMAV_PORT=3310`
- [ ] Upload the harmless EICAR test file and confirm that it is rejected. While the scanner is down, files stay locked

## AWS SES (email)

- [ ] Verify the domain; add DKIM, SPF and DMARC records; request production access
- [ ] Create a configuration set that sends bounces and complaints to an SNS topic
- [ ] Subscribe `https://{site}/api/webhooks/ses` to the topic. It confirms itself, but only for the topic in `SES_SNS_TOPIC_ARN`
- [ ] Set `EMAIL_PROVIDER=ses`, `EMAIL_FROM`, `SES_REGION`, `SES_CONFIGURATION_SET`, `SES_SNS_TOPIC_ARN`
- [ ] Send to `bounce@simulator.amazonses.com` and confirm that the address is suppressed

## Cloudflare

- [ ] Proxy the domain, set TLS to Full (strict), and turn on the managed WAF rules
- [ ] Create a Turnstile widget; set `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`
- [ ] Set `CLIENT_IP_HEADER=cf-connecting-ip`, **and** block traffic that goes around Cloudflare. Otherwise visitors can forge the header and avoid rate limits

## Square (sandbox)

- [ ] Create a sandbox application; set `SQUARE_ACCESS_TOKEN`, `SQUARE_APPLICATION_ID`, `SQUARE_LOCATION_ID`
- [ ] Add the webhook `https://{site}/api/webhooks/square` for subscription, invoice, payment, refund and dispute events; set `SQUARE_WEBHOOK_SIGNATURE_KEY`
- [ ] In **Memberships**, set Square to Active, then test checkout, renewal, failed payment, refund and cancellation

## PayPal (sandbox)

- [ ] Create a sandbox app; set `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`
- [ ] Add the webhook `https://{site}/api/webhooks/paypal` for subscription, sale and dispute events; set `PAYPAL_WEBHOOK_ID`
- [ ] Set PayPal to Active and run the same tests

Both processors restrict multi-level marketing and financial services. Get **written acceptance of the full business model** before any production credentials exist.

## Funding partners

| Partner | State |
|---|---|
| David Allen Capital | By hand only: staff download the package, use the partner's own portal, and record the reference. No API is assumed. Real use needs written permission |
| Sandbox Capital | Fictional. Shows how an API partner would work |
| Engine, PX, Lendio, LeadsMarket, National Business Capital, Fundwise | Names only. No agreement and no integration |

To add an API partner: get a signed agreement, write an adapter in `src/server/partners/adapters.ts`, store its key as an environment secret, and test it before setting the partner to Approved.

## Others

- **NHTSA vehicle lookup:** free and needs no key. Off until someone turns it on in Integrations.
- **Teller, DocuSeal, text extraction, SMS, credit and identity services:** not built.
