-- Human-readable identifiers. These are labels only, never authorization tokens.
CREATE SEQUENCE member_number_seq;
CREATE SEQUENCE client_number_seq;
CREATE SEQUENCE application_number_seq;
CREATE SEQUENCE submission_number_seq;
CREATE SEQUENCE payout_batch_number_seq;
CREATE SEQUENCE ticket_number_seq;

-- Append-only tables: corrections are new rows.
CREATE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;

CREATE TRIGGER journal_entry_append_only BEFORE UPDATE OR DELETE ON "JournalEntry" FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER journal_line_append_only BEFORE UPDATE OR DELETE ON "JournalLine" FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER audit_event_append_only BEFORE UPDATE OR DELETE ON "AuditEvent" FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER submission_event_append_only BEFORE UPDATE OR DELETE ON "SubmissionStatusEvent" FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER application_event_append_only BEFORE UPDATE OR DELETE ON "ApplicationStatusEvent" FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER submission_snapshot_append_only BEFORE UPDATE OR DELETE ON "SubmissionDocumentSnapshot" FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER acceptance_append_only BEFORE UPDATE OR DELETE ON "AgreementAcceptance" FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Every journal entry must have lines and balance by the time its transaction commits.
CREATE FUNCTION assert_journal_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target uuid := CASE WHEN TG_TABLE_NAME = 'JournalEntry' THEN NEW.id ELSE (to_jsonb(NEW)->>'entryId')::uuid END;
  debits numeric; credits numeric; n int;
BEGIN
  SELECT coalesce(sum("debitCents"),0), coalesce(sum("creditCents"),0), count(*) INTO debits, credits, n
    FROM "JournalLine" WHERE "entryId" = target;
  IF n < 2 OR debits <> credits OR debits = 0 THEN
    RAISE EXCEPTION 'journal entry % is not balanced (debits %, credits %, lines %)', target, debits, credits, n
      ;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER journal_entry_balanced AFTER INSERT ON "JournalEntry" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION assert_journal_balanced();
CREATE CONSTRAINT TRIGGER journal_line_balanced AFTER INSERT ON "JournalLine" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION assert_journal_balanced();

ALTER TABLE "JournalLine" ADD CONSTRAINT journal_line_one_sided
  CHECK ("debitCents" >= 0 AND "creditCents" >= 0 AND ("debitCents" = 0) <> ("creditCents" = 0));

-- Attribution, once frozen at submission, cannot be changed even by a buggy service.
CREATE FUNCTION freeze_attribution() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."attributionSnapshot" IS NOT NULL AND (
       NEW."attributionSnapshot" IS DISTINCT FROM OLD."attributionSnapshot"
    OR NEW."attributedMemberId" IS DISTINCT FROM OLD."attributedMemberId") THEN
    RAISE EXCEPTION 'application attribution is frozen after submission';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER application_attribution_frozen BEFORE UPDATE ON "Application" FOR EACH ROW EXECUTE FUNCTION freeze_attribution();

-- Sponsorship: no self-sponsorship, one open edge per member.
ALTER TABLE "SponsorEdge" ADD CONSTRAINT sponsor_not_self CHECK ("memberId" <> "sponsorId");
ALTER TABLE "SponsorEdge" ADD CONSTRAINT one_open_sponsor EXCLUDE USING btree ("memberId" WITH =) WHERE ("effectiveTo" IS NULL);

-- One open attribution per customer.
ALTER TABLE "ClientAttribution" ADD CONSTRAINT one_open_attribution EXCLUDE USING btree ("clientId" WITH =) WHERE ("endedAt" IS NULL);

-- A destination account can hold only one in-flight submission per application.
ALTER TABLE "Submission" ADD CONSTRAINT one_active_submission_per_account
  EXCLUDE USING btree ("applicationId" WITH =, "partnerAccountId" WITH =) WHERE ("status" NOT IN ('DECLINED', 'WITHDRAWN'));

-- Money sanity.
ALTER TABLE "Funding" ADD CONSTRAINT funding_positive CHECK ("fundedCents" > 0 AND "expectedFeeCents" >= 0);
ALTER TABLE "RevenueReceipt" ADD CONSTRAINT receipt_sign CHECK (("kind" = 'RECEIPT' AND "amountCents" > 0) OR ("kind" = 'REVERSAL' AND "amountCents" < 0) OR ("kind" = 'ADJUSTMENT' AND "amountCents" <> 0));
ALTER TABLE "PayoutItem" ADD CONSTRAINT payout_positive CHECK ("amountCents" > 0);
ALTER TABLE "CompensationRule" ADD CONSTRAINT rate_range CHECK ("rateBps" BETWEEN 0 AND 10000 AND "level" >= 0 AND "fixedCents" >= 0);
