import "server-only";
import { db } from "@/lib/db";
import { AppError, conflict } from "@/lib/errors";
import { formatDay } from "@/lib/format";
import { requireMember, type Actor } from "./actor";
import { audit } from "./audit";
import { cancelSubscription, runningSubscriptions } from "./billing/service";
import { finalWindow } from "./finance/payouts";
import { notify } from "./notify";

/**
 * The member ends their own membership. Renewals stop first, so nobody leaves and is still charged. Applications that
 * were already submitted keep their commission; new ones are not credited.
 */
export async function leaveMembership(actor: Actor, agreed: boolean) {
  const memberId = requireMember(actor);
  if (!agreed) throw new AppError("Please confirm that you want to end your membership.");
  const m = await db.member.findUniqueOrThrow({ where: { id: memberId } });
  if (m.status !== "ACTIVE") throw conflict("Only an active membership can be ended here. Contact support.");
  for (const s of await runningSubscriptions(memberId)) await cancelSubscription(actor, s.id);
  await db.$transaction(async (tx) => {
    const leftAt = new Date();
    const { count } = await tx.member.updateMany({ where: { id: memberId, status: "ACTIVE" }, data: { status: "LEFT", leftAt } });
    if (!count) throw conflict("Your membership already ended.");
    const w = await finalWindow(leftAt, tx);
    await audit(tx, actor, "member.left", "Member", memberId);
    await notify(tx, { userId: actor.userId, title: "Your membership has ended", body: `A balance below the smallest payout is paid between ${formatDay(w.from)} and ${formatDay(w.by)}.`, href: "/member/commissions" });
  });
}
