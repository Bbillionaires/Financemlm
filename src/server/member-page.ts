import "server-only";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { subscriptionTier } from "./attribution";
import { memberPage } from "./session";
export async function memberFile() {
  const actor = await memberPage();
  const [member, tier] = await Promise.all([db.member.findUniqueOrThrow({ where: { id: actor.memberId } }), subscriptionTier(db, actor.memberId)]);
  const features = ((await db.membershipPlanVersion.findFirst({ where: { plan: { code: tier }, status: { not: "RETIRED" } }, orderBy: { version: "desc" }, select: { features: true } }))?.features ?? []) as string[];
  return { actor, member, tier, features, link: `${env().APP_URL}/m/${member.publicSlug}` };
}
