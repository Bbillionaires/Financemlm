import "server-only";
import { db } from "@/lib/db";
import { FALLBACK_BRAND } from "../brand";
import { DEFAULT_DISCLOSURE, PRODUCT_SEEDS } from "../catalog/defaults";
import { formDefinition } from "../catalog/forms";
import { RULES, type RuleKey } from "../rules";

const PLANS = [
  { code: "FREE", name: "Free participant", price: 0n, features: ["WEBSITE", "STANDARD_CRM"] },
  { code: "BASIC", name: "Basic", price: 2999n, features: ["WEBSITE", "STANDARD_CRM", "MARKETING"] },
  { code: "PROFESSIONAL", name: "Professional", price: 5999n, features: ["WEBSITE", "STANDARD_CRM", "MARKETING", "ADVANCED_CRM"] },
  { code: "AGENCY", name: "Agency", price: 9999n, features: ["WEBSITE", "STANDARD_CRM", "MARKETING", "ADVANCED_CRM", "TEAM_ANALYTICS"] },
];

export const GATES: [code: string, title: string, description: string][] = [
  ["01_ENTITY", "Legal entity and brand", "Formation documents, approved brand name and domain ownership."],
  ["02_JURISDICTION", "State and product permissions", "Counsel opinion on lending, broker and lead-generation licensing for each open state and product."],
  ["03_COMPENSATION", "Lawful compensation design", "Counsel approval of the exact compensation plan version, including any multi-level or subscription element."],
  ["04_PARTNERS", "Partner and account permissions", "Signed partner terms that permit this use, including DAC account holder and sub-affiliate treatment."],
  ["05_PROCESSORS", "Payment processor acceptance", "Written acceptance of the full business model from Square and/or PayPal for the correct legal entity."],
  ["06_NOTICES", "Contracts and consumer notices", "Final terms, privacy notice (GLBA), disclosures, electronic consent and member agreement."],
  ["07_SECURITY", "Security review and backup restore", "Independent security test, resolved findings and a timed restore from backup."],
  ["08_PAYOUTS", "Payout and accounting controls", "Bank ACH process, tax onboarding, reviewer separation and accounting sign-off."],
];

const AGREEMENTS: [code: string, title: string, body: string][] = [
  ["TERMS", "Terms of use (draft)", "DRAFT FOR LEGAL REVIEW. This marketplace refers applicants to independent funding partners. It is not a lender and does not make credit decisions. This sandbox must not be used with real personal information."],
  ["PRIVACY", "Privacy notice (draft)", "DRAFT FOR LEGAL REVIEW. We collect the information you enter and the documents you upload to prepare your application. We share it with a funding partner only after you agree to that partner. Referring members can see your first name, last initial and application status, but not your answers, documents or contact details. You can ask for a copy of your data or for its deletion."],
  ["MEMBER_AGREEMENT", "Member agreement (draft)", "DRAFT FOR LEGAL REVIEW. Members refer customers. Members do not give credit advice, quote rates, collect documents by email, promise approvals or make earnings claims. Paid software is optional and does not create a right to compensation. No compensation is owed for recruiting participants."],
  ["COMPLIANCE_TRAINING", "Compliance training (draft)", "1. Describe the marketplace as a referral service, never as a lender.\n2. Never promise approval, rates or timing.\n3. Never ask for documents, Social Security numbers or bank logins. Customers upload in their own portal.\n4. Residential mortgage referrals earn no compensation.\n5. Only use approved marketing materials, and get permission before texting or calling.\n6. Never state or imply what someone will earn."],
];

const INTEGRATIONS: [code: string, name: string, category: string, capability: string, envKeys: string[], notes: string][] = [
  ["storage", "File storage", "Infrastructure", "Private object storage with signed links", ["STORAGE_PROVIDER", "S3_BUCKET", "S3_RESTRICTED_BUCKET"], "Local disk in development, AWS S3 when deployed."],
  ["scanner", "Malware scanning", "Infrastructure", "Scan every upload before release", ["SCANNER_PROVIDER", "CLAMAV_HOST"], "Fails closed: unscanned files stay quarantined."],
  ["email", "Email", "Infrastructure", "Transactional email", ["EMAIL_PROVIDER", "EMAIL_FROM", "SES_REGION"], "AWS SES when deployed."],
  ["turnstile", "Cloudflare Turnstile", "Infrastructure", "Bot protection on sign-up", ["NEXT_PUBLIC_TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY"], "Required in production."],
  ["square", "Square", "Billing", "Hosted checkout, subscriptions, webhooks", ["SQUARE_ACCESS_TOKEN", "SQUARE_LOCATION_ID", "SQUARE_WEBHOOK_SIGNATURE_KEY"], "Sandbox only until written acceptance is on file."],
  ["paypal", "PayPal", "Billing", "Hosted approval, subscriptions, webhooks", ["PAYPAL_CLIENT_ID", "PAYPAL_CLIENT_SECRET", "PAYPAL_WEBHOOK_ID"], "Sandbox only. PayPal requires pre-approval for direct selling."],
  ["vin", "NHTSA vPIC", "Data", "Vehicle identification lookup", [], "Free public API. No key."],
  ["teller", "Teller bank data", "Data", "Not implemented. Manual statement upload is used instead", [], "Needs commercial terms and explicit customer consent."],
  ["docusign", "E-signature", "Documents", "Not implemented. Versioned click-to-accept is used instead", [], "DocuSeal licensing not yet verified."],
  ["ocr", "Text extraction", "Documents", "Not implemented. Staff review documents by hand", [], "Extraction would never count as verification."],
];

type PartnerSeed = { code: string; name: string; kind: string; adapter: "manual" | "mock" | "stub"; notes: string };
const PARTNERS: PartnerSeed[] = [
  { code: "DAC", name: "David Allen Capital", kind: "BROKER_NETWORK", adapter: "manual", notes: "Owner's personal account. Manual, assisted entry only. No API is asserted and sub-affiliate use is not confirmed." },
  { code: "SANDBOX", name: "Sandbox Capital (mock)", kind: "DIRECT_LENDER", adapter: "mock", notes: "Fictional partner used to exercise the API adapter path." },
  ...([["ENGINE", "Engine by MoneyLion"], ["PX", "PX"], ["LENDIO", "Lendio"], ["LEADSMARKET", "LeadsMarket"], ["NBC", "National Business Capital"], ["FUNDWISE", "Fundwise"]] as const)
    .map(([code, name]) => ({ code, name, kind: "AGGREGATOR", adapter: "stub" as const, notes: "Candidate. No agreement, terms or API access on file." })),
];

const TIERS = { FREE: [0, 0], BASIC: [2000, 25], PROFESSIONAL: [3500, 75], AGENCY: [5000, 150] } as const;
const RECRUIT = { BASIC: 500n, PROFESSIONAL: 1000n, AGENCY: 2000n } as const;

function ownerRules(basicBps: number) {
  return [
    ...Object.entries(TIERS).flatMap(([tier, [direct, override]]) => [
      { kind: "DIRECT", tier, level: 0, rateBps: tier === "BASIC" ? basicBps : direct },
      { kind: "OVERRIDE", tier, level: 1, rateBps: override },
    ]),
    ...Object.entries(RECRUIT).map(([tier, fixedCents]) => ({ kind: "SUBSCRIPTION_REFERRAL", tier, level: 1, fixedCents })),
  ];
}

/** Idempotent. Safe in every environment: it opens no state, approves no partner and signs no gate. */
export async function seedReference() {
  const { id: _id, slug, ...brand } = FALLBACK_BRAND;
  await db.organization.upsert({ where: { slug }, create: { slug, ...brand }, update: {} });

  for (const key of Object.keys(RULES) as RuleKey[]) {
    await db.businessRule.upsert({ where: { key }, create: { key, value: RULES[key].default, description: RULES[key].description }, update: {} });
  }
  for (const [code, title, description] of GATES) {
    await db.launchGate.upsert({ where: { code }, create: { code, title, description }, update: { title, description } });
  }
  for (const [code, title, body] of AGREEMENTS) {
    await db.agreement.upsert({ where: { code_version: { code, version: 1 } }, create: { code, version: 1, title, body, status: "PUBLISHED" }, update: {} });
  }
  for (const [code, name, category, capability, envKeys, notes] of INTEGRATIONS) {
    const enabled = ["storage", "scanner", "email"].includes(code);
    await db.integrationConfig.upsert({ where: { code }, create: { code, name, category, capability, envKeys, notes, enabled }, update: { name, category, capability, envKeys, notes } });
  }
  for (const [i, p] of PLANS.entries()) {
    const plan = await db.membershipPlan.upsert({ where: { code: p.code }, create: { code: p.code, name: p.name, sortOrder: i }, update: {} });
    // Prices are the owner's suggestions, so paid plans stay in DRAFT until someone publishes them.
    await db.membershipPlanVersion.upsert({ where: { planId_version: { planId: plan.id, version: 1 } }, create: { planId: plan.id, version: 1, priceCents: p.price, features: p.features, status: p.code === "FREE" ? "PUBLISHED" : "DRAFT" }, update: {} });
  }

  for (const [i, p] of PRODUCT_SEEDS.entries()) {
    const product = await db.product.upsert({
      where: { code: p.code },
      create: { code: p.code, name: p.name, category: p.category, summary: p.summary, purpose: p.purpose, residentialMortgage: p.residentialMortgage ?? false, referralCompAllowed: p.referralCompAllowed, sortOrder: i },
      update: {},
    });
    if (await db.productVersion.findUnique({ where: { productId_version: { productId: product.id, version: 1 } } })) continue;
    const form = await db.formSchema.create({ data: { code: p.code, version: 1, definition: formDefinition.parse(p.form) } });
    await db.productVersion.create({
      data: {
        productId: product.id, version: 1, status: "PUBLISHED", formSchemaId: form.id, minAmountCents: BigInt(p.min) * 100n, maxAmountCents: BigInt(p.max) * 100n, disclosure: DEFAULT_DISCLOSURE,
        requirements: { create: p.docs.map(([category, label, minFiles = 1, extra], n) => ({ category, label, minFiles, required: !extra?.optional, condition: extra?.condition, sortOrder: n })) },
      },
    });
  }

  for (const p of PARTNERS) {
    await db.partner.upsert({
      where: { code: p.code }, update: {},
      create: { code: p.code, name: p.name, kind: p.kind, adapter: p.adapter, internalNotes: p.notes, customerDisclosure: `Your application details and the listed documents will be shared with ${p.name}, which will make its own decision and may contact you directly.` },
    });
  }

  const owner = await db.compensationPlan.upsert({
    where: { code: "OWNER_PROPOSED" }, update: {},
    create: { code: "OWNER_PROPOSED", name: "Owner-proposed tiers", description: "The owner's proposed economics. Simulation only. Earning tiers tied to a paid subscription have not been reviewed by counsel." },
  });
  const alt = await db.compensationPlan.upsert({
    where: { code: "PRODUCTION_RANK" }, update: {},
    create: { code: "PRODUCTION_RANK", name: "Production-based ranks", description: "Free to join. Rank comes only from funded volume by genuine outside customers. No recruitment or subscription payments. Still needs counsel approval." },
  });
  const both = await db.compensationPlan.upsert({
    where: { code: "COMBINED" }, update: {},
    create: { code: "COMBINED", name: "Combined plan", description: "The owner's current model. Free members start at 10% and earn higher rates from funded results. Paid packages set the rate directly. The higher one applies. Recruiting is never paid." },
  });
  const levels = [{ rank: "STARTER", volumeCents: 0 }, { rank: "PRODUCER", volumeCents: 250_000_00 }, { rank: "LEADER", volumeCents: 1_000_000_00 }];
  const versions = [
    { planId: owner.id, version: 1, label: "Basic 20%, override on collected fee", status: "DRAFT", tierSource: "SUBSCRIPTION", overrideBasis: "COLLECTED_FEE", rules: ownerRules(2000) },
    { planId: owner.id, version: 2, label: "Basic 25% alternative", status: "DRAFT", tierSource: "SUBSCRIPTION", overrideBasis: "COLLECTED_FEE", rules: ownerRules(2500) },
    { planId: owner.id, version: 3, label: "Basic 20%, override on funded principal", status: "DRAFT", tierSource: "SUBSCRIPTION", overrideBasis: "FUNDED_PRINCIPAL", rules: ownerRules(2000) },
    {
      planId: alt.id, version: 1, label: "Production ranks, no overrides", status: "DRAFT", tierSource: "PRODUCTION_RANK", overrideBasis: "COLLECTED_FEE", maxDepth: 0,
      rankThresholds: levels,
      rules: [["STARTER", 2000], ["PRODUCER", 3500], ["LEADER", 5000]].map(([tier, rateBps]) => ({ kind: "DIRECT", tier: tier as string, level: 0, rateBps: rateBps as number })),
    },
    {
      planId: both.id, version: 1, label: "Free from 10%, or a paid package", status: "DRAFT", tierSource: "COMBINED", overrideBasis: "COLLECTED_FEE", rankThresholds: levels,
      rules: [
        ...ownerRules(2000).filter((r) => r.kind !== "SUBSCRIPTION_REFERRAL" && r.tier !== "FREE"),
        ...[["FREE", 1000], ["PRODUCER", 3500], ["LEADER", 5000]].map(([tier, rateBps]) => ({ kind: "DIRECT", tier: tier as string, level: 0, rateBps: rateBps as number })),
      ],
    },
  ];
  const isNew = !(await db.compensationPlanVersion.findUnique({ where: { planId_version: { planId: both.id, version: 1 } } }));
  for (const { rules, ...v } of versions) {
    const exists = await db.compensationPlanVersion.findUnique({ where: { planId_version: { planId: v.planId, version: v.version } } });
    if (!exists) await db.compensationPlanVersion.create({ data: { ...v, minRetentionBps: 2000, rules: { create: rules } } });
  }

  // The owner chose the combined model, so it takes over once. The earlier sandbox plan becomes a draft and can be chosen again.
  if (isNew && !(await db.compensationPlanVersion.count({ where: { status: "APPROVED" } }))) await db.$transaction([
    db.compensationPlanVersion.updateMany({ where: { status: "SANDBOX_ACTIVE" }, data: { status: "DRAFT" } }),
    db.compensationPlanVersion.update({ where: { planId_version: { planId: both.id, version: 1 } }, data: { status: "SANDBOX_ACTIVE" } }),
  ]);

  await db.paymentProviderAccount.upsert({
    where: { provider_environment: { provider: "DEMO", environment: "demo" } }, update: {},
    create: { provider: "DEMO", environment: "demo", legalEntity: "Demonstration only", status: "ACTIVE" },
  });
  for (const provider of ["SQUARE", "PAYPAL"] as const) {
    await db.paymentProviderAccount.upsert({
      where: { provider_environment: { provider, environment: "sandbox" } }, update: {},
      create: { provider, environment: "sandbox", legalEntity: "Not confirmed", status: "DISABLED", statusReason: "Sandbox credentials not configured" },
    });
  }
  if (!(await db.marketingMaterial.count())) {
    await db.marketingMaterial.createMany({ data: [
      { title: "Short introduction", channel: "Social post", status: "PUBLISHED", body: "I refer business owners to a funding marketplace that works with several funding partners. You apply once, and you choose who sees your file. It is a referral service, not a lender, and approval is never guaranteed." },
      { title: "Email reply", channel: "Email", status: "PUBLISHED", body: "Thanks for asking about funding. You can start an application from my page. Please upload documents only in your own portal, never by email. The funding partner makes the decision and sets the terms." },
    ] });
  }
}
