-- CreateTable
CREATE TABLE "DestinationProposal" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "partnerId" UUID NOT NULL,
    "partnerAccountId" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "consentId" UUID,
    "proposedBy" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "DestinationProposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerEvent" (
    "id" UUID NOT NULL,
    "partnerId" UUID NOT NULL,
    "externalEventId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PartnerEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DestinationProposal_consentId_key" ON "DestinationProposal"("consentId");

-- CreateIndex
CREATE INDEX "DestinationProposal_applicationId_status_idx" ON "DestinationProposal"("applicationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerEvent_partnerId_externalEventId_key" ON "PartnerEvent"("partnerId", "externalEventId");

-- AddForeignKey
ALTER TABLE "DestinationProposal" ADD CONSTRAINT "DestinationProposal_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DestinationProposal" ADD CONSTRAINT "DestinationProposal_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DestinationProposal" ADD CONSTRAINT "DestinationProposal_consentId_fkey" FOREIGN KEY ("consentId") REFERENCES "Consent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartnerEvent" ADD CONSTRAINT "PartnerEvent_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
