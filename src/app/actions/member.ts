"use server";
import { redirect } from "next/navigation";
import { action } from "@/server/action";
import { addMemberNote } from "@/server/applications";
import { cancelSubscription, changePlan, completeDemoCheckout, startCheckout } from "@/server/billing/service";
import { openDispute } from "@/server/finance/commissions";
import { startPayeeOnboarding } from "@/server/finance/payouts";
import { leaveMembership } from "@/server/leaving";
import { updateProfile } from "@/server/members";

export const saveMemberPage = action(async (a, f) => {
  await updateProfile(a, { displayName: f.str("displayName", 80), contactEmail: f.email("contactEmail"), contactPhone: f.opt("contactPhone", 30), bio: f.opt("bio", 600), publicSlug: f.str("publicSlug", 40).toLowerCase() });
});
export const leave = action(async (a, f) => { await leaveMembership(a, f.bool("agree")); redirect("/member"); });
export const addNote = action(async (a, f) => { await addMemberNote(a, f.id("id"), f.str("body", 2000), f.optDate("followUpAt")); return "Note added."; });
export const dispute = action(async (a, f) => { await openDispute(a, f.id("id"), f.str("reason", 1000)); return "We will look into it. The commission is on hold until then."; });
export const savePayee = action(async (a, f) => { await startPayeeOnboarding(a, f.str("legalName", 160)); return "Saved. Our finance team will contact you with the bank's secure form."; });
export const buyPlan = action(async (a, f) => redirect(await startCheckout(a, f.str("plan", 40), f.oneOf("provider", ["DEMO", "SQUARE", "PAYPAL"]), f.bool("agree"))));
export const switchPlan = action(async (a, f) => { const url = await changePlan(a, f.id("id"), f.str("plan", 40), f.bool("agree")); if (url) redirect(url); return "Plan changed."; });
export const stopPlan = action(async (a, f) => { await cancelSubscription(a, f.id("id")); return "Your plan will not renew."; });
export const finishDemoCheckout = action(async (a, f) => { await completeDemoCheckout(a, f.id("id"), f.oneOf("answer", ["approve", "decline"]) === "approve"); redirect("/member/billing?checkout=returned"); });
