import type { FormField } from "./forms";

/** Seed data only. Everything here becomes editable, versioned rows. Document lists are starting points, not lender rules. */

export const DOCUMENT_CATEGORIES = {
  IDENTITY: { label: "Government ID", sensitivity: "SENSITIVE" },
  BANK_STATEMENT: { label: "Bank statement", sensitivity: "SENSITIVE" },
  PROCESSING_STATEMENT: { label: "Card processing statement", sensitivity: "SENSITIVE" },
  INCOME: { label: "Income or pay stub", sensitivity: "SENSITIVE" },
  TAX_RETURN: { label: "Tax return or W-2", sensitivity: "SENSITIVE" },
  FINANCIAL_STATEMENT: { label: "Financial statement", sensitivity: "SENSITIVE" },
  DEBT_SCHEDULE: { label: "Debts and obligations", sensitivity: "SENSITIVE" },
  BUSINESS_REGISTRATION: { label: "Business registration or EIN letter", sensitivity: "STANDARD" },
  OWNERSHIP: { label: "Ownership or entity document", sensitivity: "STANDARD" },
  APPLICATION_FORM: { label: "Signed application form", sensitivity: "SENSITIVE" },
  PROFESSIONAL_LICENSE: { label: "Professional license or credentials", sensitivity: "STANDARD" },
  INVOICE: { label: "Invoice or quote", sensitivity: "STANDARD" },
  RECEIVABLES: { label: "Receivables aging or inventory", sensitivity: "SENSITIVE" },
  CONTRACT: { label: "Contract or agreement", sensitivity: "STANDARD" },
  DELIVERY: { label: "Proof of delivery", sensitivity: "STANDARD" },
  PROPERTY: { label: "Property details", sensitivity: "STANDARD" },
  LEASE: { label: "Lease or rent roll", sensitivity: "STANDARD" },
  APPRAISAL: { label: "Appraisal", sensitivity: "STANDARD" },
  BUDGET: { label: "Budget, plans or projections", sensitivity: "STANDARD" },
  PROOF_OF_FUNDS: { label: "Proof of funds or reserves", sensitivity: "SENSITIVE" },
  LOAN_STATEMENT: { label: "Existing loan or mortgage statement", sensitivity: "SENSITIVE" },
  INSURANCE: { label: "Insurance", sensitivity: "STANDARD" },
  VEHICLE: { label: "Title, registration or vehicle photo", sensitivity: "STANDARD" },
  ADDRESS_PROOF: { label: "Proof of address", sensitivity: "SENSITIVE" },
  LEGAL_CASE: { label: "Case document", sensitivity: "RESTRICTED" },
  MEDICAL: { label: "Authorized medical evidence", sensitivity: "RESTRICTED" },
  OTHER: { label: "Other", sensitivity: "SENSITIVE" },
} as const;
export type DocumentCategory = keyof typeof DOCUMENT_CATEGORIES;
export const isCategory = (c: string): c is DocumentCategory => c in DOCUMENT_CATEGORIES;
export const categoryLabel = (c: string) => (isCategory(c) ? DOCUMENT_CATEGORIES[c].label : c);

type Req = [category: DocumentCategory, label: string, minFiles?: number, extra?: { optional?: true; condition?: { field: string; equals: string | boolean } }];

export type ProductSeed = {
  code: string; name: string; category: string; summary: string; purpose: "BUSINESS" | "CONSUMER";
  residentialMortgage?: true; referralCompAllowed: boolean; min: number; max: number; form: FormField[]; docs: Req[];
};

const f = (name: string, label: string, type: FormField["type"], extra: Partial<FormField> = {}): FormField =>
  ({ name, label, type, required: true, ...extra });

const useOfFunds = f("useOfFunds", "What will the funds be used for?", "textarea");
const revenue = f("monthlyRevenue", "Average monthly revenue", "money");
const months = f("monthsInBusiness", "Months in business", "integer");
const hasAdvances = f("hasOpenAdvances", "The business has open advances or loans", "boolean", { required: false });
const advances = f("openAdvanceBalance", "Approximate balance still owed", "money", { showIf: { field: "hasOpenAdvances", equals: true } });
const incomeBand = f("incomeBand", "Monthly income before tax", "select", { options: ["Under $2,000", "$2,000 to $4,000", "$4,000 to $7,000", "Over $7,000"] });
const propertyState = f("propertyDescription", "Property type and location (city and state)", "text");
const exit = f("exitStrategy", "How will the financing be repaid?", "textarea");
const obligations = { condition: { field: "hasOpenAdvances", equals: true } };

export const PRODUCT_SEEDS: ProductSeed[] = [
  { code: "MCA", name: "Merchant cash advance", category: "Business cash flow", purpose: "BUSINESS", referralCompAllowed: true, min: 5_000, max: 500_000,
    summary: "An advance against future sales, repaid as a share of revenue. It is a purchase of receivables, not a loan, and can cost more than other options.",
    form: [useOfFunds, revenue, months, f("acceptsCards", "The business takes card payments", "boolean", { required: false }), hasAdvances, advances],
    docs: [["IDENTITY", "Owner ID"], ["BANK_STATEMENT", "Business bank statements, most recent months", 6], ["BUSINESS_REGISTRATION", "Business registration or EIN letter"],
      ["PROCESSING_STATEMENT", "Card processing statements", 3, { condition: { field: "acceptsCards", equals: true } }], ["DEBT_SCHEDULE", "Balance letters for open advances", 1, obligations]] },
  { code: "BUSINESS_LOC", name: "Business line of credit", category: "Business cash flow", purpose: "BUSINESS", referralCompAllowed: true, min: 10_000, max: 1_000_000,
    summary: "A revolving limit a business can draw on and repay as needed.",
    form: [useOfFunds, revenue, months, hasAdvances, advances],
    docs: [["IDENTITY", "Owner ID"], ["BANK_STATEMENT", "Business bank statements", 3], ["BUSINESS_REGISTRATION", "Business registration or EIN letter"], ["FINANCIAL_STATEMENT", "Profit and loss, balance sheet", 1, { optional: true }], ["TAX_RETURN", "Business tax return", 1, { optional: true }]] },
  { code: "EQUIPMENT", name: "Equipment financing", category: "Business assets", purpose: "BUSINESS", referralCompAllowed: true, min: 5_000, max: 2_000_000,
    summary: "Financing for machinery, vehicles or technology, usually secured by the equipment itself.",
    form: [f("equipment", "Equipment and vendor", "text"), f("condition", "Condition", "select", { options: ["New", "Used"] }), revenue, months],
    docs: [["INVOICE", "Equipment quote or invoice"], ["BANK_STATEMENT", "Business bank statements", 3], ["FINANCIAL_STATEMENT", "Financial statements", 1, { optional: true }]] },
  { code: "INVOICE_FACTORING", name: "Invoice financing and factoring", category: "Business cash flow", purpose: "BUSINESS", referralCompAllowed: true, min: 5_000, max: 5_000_000,
    summary: "Cash against unpaid invoices owed by other businesses.",
    form: [f("customerCount", "How many customers do you invoice?", "integer"), f("openReceivables", "Total unpaid invoices", "money"), f("terms", "Usual payment terms", "select", { options: ["Net 15", "Net 30", "Net 60", "Net 90"] })],
    docs: [["INVOICE", "Sample invoices", 2], ["RECEIVABLES", "Receivables aging report"], ["CONTRACT", "Customer contracts", 1, { optional: true }], ["DELIVERY", "Delivery evidence", 1, { optional: true }], ["BANK_STATEMENT", "Business bank statements", 3]] },
  { code: "SBA", name: "SBA loan", category: "Business term financing", purpose: "BUSINESS", referralCompAllowed: false, min: 25_000, max: 5_000_000,
    summary: "Government-backed term loans made by approved lenders. Agent and referral fees are regulated and must be disclosed.",
    form: [useOfFunds, revenue, months, f("ownersOver20", "Number of owners holding 20% or more", "integer")],
    docs: [["TAX_RETURN", "Business and personal tax returns", 3], ["BUDGET", "Business plan or projections"], ["OWNERSHIP", "Ownership documents"], ["DEBT_SCHEDULE", "Debt schedule"], ["FINANCIAL_STATEMENT", "Financial statements"]] },
  { code: "LAW_FIRM", name: "Law firm financing", category: "Legal", purpose: "BUSINESS", referralCompAllowed: false, min: 25_000, max: 10_000_000,
    summary: "Working capital for law firms. Attorney ethics rules limit referral arrangements.",
    form: [useOfFunds, f("attorneyCount", "Number of attorneys", "integer"), revenue],
    docs: [["BUSINESS_REGISTRATION", "Firm registration"], ["PROFESSIONAL_LICENSE", "Attorney credentials"], ["FINANCIAL_STATEMENT", "Financial statements"], ["BANK_STATEMENT", "Bank statements", 3], ["RECEIVABLES", "Receivables or authorized case inventory", 1, { optional: true }]] },
  { code: "FIX_FLIP", name: "Fix-and-flip investment financing", category: "Investment property", purpose: "BUSINESS", referralCompAllowed: true, min: 50_000, max: 5_000_000,
    summary: "Short-term financing to buy and renovate property held for investment, not a home you will live in.",
    form: [propertyState, f("purchasePrice", "Purchase price", "money"), f("renovationBudget", "Renovation budget", "money"), f("projectsCompleted", "Similar projects completed", "integer"), exit],
    docs: [["CONTRACT", "Purchase contract"], ["PROPERTY", "Property details"], ["BUDGET", "Renovation budget"], ["OWNERSHIP", "Entity documents"], ["PROOF_OF_FUNDS", "Proof of funds"]] },
  { code: "DSCR", name: "DSCR rental property loan", category: "Investment property", purpose: "BUSINESS", referralCompAllowed: false, min: 75_000, max: 5_000_000,
    summary: "Rental property financing qualified mainly on the property's income.",
    form: [propertyState, f("monthlyRent", "Current or expected monthly rent", "money"), f("purchaseOrRefinance", "Purpose", "select", { options: ["Purchase", "Refinance"] })],
    docs: [["LEASE", "Lease or rent roll"], ["APPRAISAL", "Appraisal, when available", 1, { optional: true }], ["PROPERTY", "Property details"], ["OWNERSHIP", "Entity documents"], ["PROOF_OF_FUNDS", "Proof of reserves"]] },
  { code: "BRIDGE_CONSTRUCTION", name: "Bridge and construction financing", category: "Investment property", purpose: "BUSINESS", referralCompAllowed: true, min: 100_000, max: 25_000_000,
    summary: "Short-term financing for acquisition, transition or ground-up construction of commercial property.",
    form: [propertyState, f("projectType", "Project", "select", { options: ["Bridge", "Construction"] }), f("existingLiens", "Existing liens", "money", { required: false }), exit],
    docs: [["PROPERTY", "Property details"], ["DEBT_SCHEDULE", "Existing liens"], ["PROOF_OF_FUNDS", "Proof of equity"], ["BUDGET", "Construction budget, plans and permits", 1, { condition: { field: "projectType", equals: "Construction" } }]] },
  { code: "PRE_SETTLEMENT", name: "Pre-settlement funding", category: "Legal", purpose: "CONSUMER", referralCompAllowed: false, min: 500, max: 250_000,
    summary: "An advance against a possible lawsuit recovery. Your attorney must be involved.",
    form: [f("caseType", "Type of case", "text"), f("attorneyName", "Attorney and firm", "text"), f("attorneyConsent", "I agree that my attorney may be contacted", "boolean"), f("priorAdvance", "I already have an advance on this case", "boolean", { required: false })],
    docs: [["IDENTITY", "Government ID"], ["LEGAL_CASE", "Complaint or case details"], ["DEBT_SCHEDULE", "Prior advance agreements", 1, { condition: { field: "priorAdvance", equals: true } }]] },
  { code: "POST_SETTLEMENT", name: "Post-settlement funding", category: "Legal", purpose: "CONSUMER", referralCompAllowed: false, min: 500, max: 500_000,
    summary: "An advance against a settlement that has been signed but not yet paid.",
    form: [f("settlementAmount", "Settlement amount", "money"), f("attorneyName", "Attorney and firm", "text"), f("attorneyConsent", "I agree that my attorney may be contacted", "boolean")],
    docs: [["IDENTITY", "Government ID"], ["LEGAL_CASE", "Signed settlement agreement"], ["LEGAL_CASE", "Lien and disbursement details", 2]] },
  { code: "PERSONAL_LOAN", name: "Personal loan", category: "Personal", purpose: "CONSUMER", referralCompAllowed: false, min: 1_000, max: 100_000,
    summary: "An unsecured installment loan from a licensed lender.",
    form: [useOfFunds, incomeBand, f("employment", "Employment", "select", { options: ["Employed", "Self-employed", "Retired", "Other"] })],
    docs: [["IDENTITY", "Government ID"], ["INCOME", "Recent pay stubs", 2], ["BANK_STATEMENT", "Bank statements", 2, { optional: true }], ["ADDRESS_PROOF", "Proof of address"]] },
  { code: "PAYDAY", name: "Payday loan", category: "Personal", purpose: "CONSUMER", referralCompAllowed: false, min: 50, max: 1_000,
    summary: "A small, short-term, high-cost loan. Restricted or unavailable in many states.",
    form: [incomeBand], docs: [["IDENTITY", "Government ID"], ["INCOME", "Income verification"]] },
  { code: "TITLE_LOAN", name: "Car title loan", category: "Vehicle", purpose: "CONSUMER", referralCompAllowed: false, min: 100, max: 50_000,
    summary: "A loan secured by a vehicle you own. You can lose the vehicle if you do not repay.",
    form: [f("vin", "Vehicle identification number (VIN)", "text"), f("mileage", "Mileage", "integer")],
    docs: [["IDENTITY", "Government ID"], ["VEHICLE", "Title, registration and photos", 3], ["ADDRESS_PROOF", "Proof of address"], ["INSURANCE", "Vehicle insurance", 1, { optional: true }]] },
  { code: "AUTO_REFI", name: "Auto refinance", category: "Vehicle", purpose: "CONSUMER", referralCompAllowed: false, min: 3_000, max: 150_000,
    summary: "Replace an existing vehicle loan with a new one.",
    form: [f("vin", "Vehicle identification number (VIN)", "text"), f("payoff", "Current payoff amount", "money"), incomeBand],
    docs: [["LOAN_STATEMENT", "Current loan or payoff statement"], ["VEHICLE", "Registration"], ["INSURANCE", "Vehicle insurance"], ["INCOME", "Income verification"]] },
  { code: "CREDIT_CARD", name: "Credit card matching", category: "Personal", purpose: "CONSUMER", referralCompAllowed: false, min: 0, max: 50_000,
    summary: "Compare cards, then apply on the issuer's own site.",
    form: [incomeBand, f("cardGoal", "What matters most?", "select", { options: ["Rewards", "Low interest", "Building credit"] })], docs: [] },
  { code: "HOME_PURCHASE", name: "Home purchase mortgage", category: "Home", purpose: "CONSUMER", residentialMortgage: true, referralCompAllowed: false, min: 50_000, max: 3_000_000,
    summary: "Handled only by a licensed mortgage provider. No referral compensation is paid on these.",
    form: [propertyState, f("purchasePrice", "Purchase price", "money"), incomeBand],
    docs: [["INCOME", "Pay stubs", 2], ["TAX_RETURN", "W-2s or tax returns", 2], ["PROOF_OF_FUNDS", "Asset statements", 2], ["CONTRACT", "Signed purchase contract"]] },
  { code: "MORTGAGE_REFI", name: "Mortgage refinance and HELOC", category: "Home", purpose: "CONSUMER", residentialMortgage: true, referralCompAllowed: false, min: 25_000, max: 3_000_000,
    summary: "Handled only by a licensed mortgage provider. No referral compensation is paid on these.",
    form: [propertyState, f("currentBalance", "Current mortgage balance", "money"), incomeBand],
    docs: [["LOAN_STATEMENT", "Mortgage statement"], ["PROPERTY", "Property tax details"], ["INSURANCE", "Homeowner's insurance"], ["INCOME", "Income verification"]] },
];

export const DEFAULT_DISCLOSURE =
  "We are a referral marketplace, not a lender. We do not make credit decisions, and submitting an application does not guarantee an offer. Funding partners decide whether to make an offer and on what terms. We may be paid by a funding partner if you receive funding.";
