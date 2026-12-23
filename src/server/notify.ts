import "server-only";
import { env } from "@/lib/env";
import type { Tx } from "@/lib/db";
import { enqueue } from "./outbox";

/** In-app notice plus, when a template is given, an email that only links back to the portal. */
export async function notify(tx: Tx, input: { userId: string; title: string; body: string; href?: string; email?: { template: string; key: string; vars?: Record<string, string>; url?: string } }) {
  await tx.notification.create({ data: { userId: input.userId, title: input.title, body: input.body, href: input.href } });
  if (input.email) {
    const user = await tx.user.findUniqueOrThrow({ where: { id: input.userId }, select: { email: true } });
    await enqueue(tx, "email.send", `email:${input.email.key}`, {
      to: user.email, template: input.email.template,
      vars: { ...input.email.vars, url: input.email.url ?? `${env().APP_URL}${input.href ?? "/dashboard"}` },
    });
  }
}
