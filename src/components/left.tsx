import { Note } from "./ui";
import { formatDay } from "@/lib/format";
import { formatCents } from "@/lib/money";
import { finalWindow } from "@/server/finance/payouts";
import { rule } from "@/server/rules";

/** What a former member can expect. Dates come from the settings in force. */
export async function LeftNote({ leftAt }: { leftAt: Date }) {
  const [w, minimum] = await Promise.all([finalWindow(leftAt), rule("minimumPayoutCents")]);
  const smallest = formatCents(BigInt(minimum), { whole: true });
  return <Note title={`Your membership ended on ${formatDay(leftAt)}`}>Applications submitted before then can still earn you a commission. A balance of {smallest} or more is paid in the next payout. A balance under {smallest} is paid between {formatDay(w.from)} and {formatDay(w.by)}. We can only pay you after your legal name and tax form are verified. To come back, contact support.</Note>;
}
