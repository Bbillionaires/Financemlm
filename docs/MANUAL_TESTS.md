# Manual tests

Start the site and the worker with demo data ([README](../README.md)). Use made-up information only. Private windows let you use several accounts at once. `tests/e2e/journey.spec.ts` runs most of A to D automatically.

## A. Referral and application

1. Signed out, open `/m/priya-shah`, choose **Start an application**, and create an account. The form says that Priya Shah referred you.
2. Open `/dev/mailbox`, follow the link, and apply for equipment financing in Florida.
3. Try to submit with an answer missing. Your other answers stay.
4. Submit. Upload one invoice and three bank statements (any small PDFs). Each becomes "Waiting for review".
5. Upload a text file renamed to `.pdf`. It is refused.

## B. Privacy

1. As `pro@demo.test`, open **Referrals**. You see a first name, last initial and progress, with no answers, documents or partner.
2. Copy that page's address and open it as `agency@demo.test`. It says "not found".
3. Copy a document link from the customer and open it as any member. It is refused.

## C. Partner

1. As `intake@demo.test`, move the application to **In review**, then **Ready**. Choose **Ask the customer** for David Allen Capital.
2. As the customer, agree.
3. As intake, prepare the package, download it, and record any reference. Move it to **Approved** and record funding of $100,000 with a $10,000 fee.
4. Ask for one more document. The customer sees the request and an email.

## D. Money

1. As `finance@demo.test`, open **Reconcile** and import a CSV with your funding reference:
   ```
   line_ref,funding_ref,type,amount,received_on
   R-1,YOUR-REFERENCE,receipt,10000.00,2026-12-05
   ```
2. Record it, then choose **Money is in the bank**. Commissions show $3,500.00 for Priya Shah and $150.00 for Alex Rivera.
3. Import the same file again. The line is a duplicate and nothing is added.
4. As each member, save a legal name in **Commissions**. As finance, approve the entries, verify both payees, and create a batch.
5. Approve as finance. You cannot approve twice, or download the file yet. Approve as `admin@demo.test`, then download it and record a bank confirmation.
6. In **Reconcile**, reverse the receipt. Both members now owe the money back from their next balance.

## Rates

1. As `free@demo.test`, open **Commissions**. "Your rate" shows 10% and what the next level needs.
2. As `basic@demo.test`, it shows 20%. As `agency@demo.test`, 50%.
3. As `finance@demo.test`, open **Rules and simulator** and simulate the combined plan: $100,000 funded, $10,000 fee, tier Free. The member gets $1,000.
4. As `free@demo.test`, open **My page** and end the membership. The public page goes offline, and the note gives the 90 and 180 day dates. To undo it, sign in as `compliance@demo.test`, open the member and choose **Restore**.

## E. Rules that must hold

| Try | Expected |
|---|---|
| Simulate $100,000 funded and a $3,000 fee, with Agency for both member and sponsor, on the funded-amount plan | Blocked, because it leaves no margin |
| Simulate a home purchase mortgage | Blocked for every plan |
| Approve an "Owner-proposed" plan for production | Not offered. The page says why |
| Set a partner to Disabled, then look at a ready application | The partner is not available |
| Propose a state approval, then approve it yourself | Refused. Someone else must |
| Add your own admin role | Refused |

## F. Software plan

1. As `free@demo.test`, buy Basic with the demo checkout. Leave the checkout page without approving. The plan does not start.
2. Approve it, then cancel. The plan stays until the paid month ends.
3. As admin, open **Memberships** and simulate a failed payment, a renewal and a chargeback.

## G. Accessibility

1. Complete the sign-in and application forms with the keyboard only. The focus outline is always visible.
2. Zoom to 200%, and use a phone. Nothing scrolls sideways.
3. Use a screen reader on the application form. Labels, hints and errors are read out. **This has not been done yet**; the automatic tests check only names, headings and layout.
