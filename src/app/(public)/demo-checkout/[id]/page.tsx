import { notFound } from "next/navigation";
import { finishDemoCheckout } from "@/app/actions/member";
import { Form, Submit } from "@/components/form";
import { Note, PageHead } from "@/components/ui";
import { env } from "@/lib/env";
import { formatCents } from "@/lib/money";
import { memberBilling } from "@/server/billing/service";
import { memberPage } from "@/server/session";
export default async function DemoCheckout({ params }: { params: Promise<{ id: string }> }) {
  if (env().APP_MODE !== "sandbox") notFound();
  const [a, { id }] = await Promise.all([memberPage(), params]);
  const s = (await memberBilling(a)).find((x) => x.id === id && x.provider === "DEMO" && x.status === "PENDING");
  if (!s) notFound();
  return <div className="wrap max-w-md! py-12"><PageHead title="Demo checkout" /><Note tone="warn" title="No money moves here">This page stands in for a payment company. Never type a real card number into it. There is nowhere to do so.</Note><p className="mb-6 text-lg">{s.planVersion.plan.name}: <strong>{formatCents(s.planVersion.priceCents)}</strong> each month</p><Form action={finishDemoCheckout} hidden={{ id }} className="flex flex-wrap gap-3"><Submit name="answer" value="approve">Approve demo payment</Submit><Submit name="answer" value="decline" tone="quiet">Decline</Submit></Form></div>;
}
