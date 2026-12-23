import "server-only";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { getBrand } from "./brand";

type Template = { subject: string; lines: string[]; action?: string };

/** Emails say that something happened and link to the portal. They never carry amounts, files or personal details. */
const TEMPLATES: Record<string, Template> = {
  verify: { subject: "Confirm your email address", lines: ["Confirm this address to finish creating your account.", "If you did not sign up, ignore this message."], action: "Confirm email" },
  reset: { subject: "Reset your password", lines: ["Use this link to choose a new password. It expires in one hour.", "If you did not ask for this, ignore this message."], action: "Reset password" },
  documentRequest: { subject: "We need a few more documents", lines: ["Your file has a new document request. Sign in to see what is needed and upload securely.", "Please do not reply with documents attached."], action: "View request" },
  documentReminder: { subject: "Reminder: documents still needed", lines: ["Some requested documents are still outstanding."], action: "View request" },
  applicationUpdate: { subject: "Your application has an update", lines: ["There is a new update on application {number}. Sign in to see the details."], action: "View application" },
  billing: { subject: "Your membership billing changed", lines: ["There is an update on your membership subscription. Sign in to see it."], action: "View billing" },
  support: { subject: "New reply to your support request", lines: ["There is a new reply on ticket {number}."], action: "View ticket" },
};

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function sendEmail(to: string, template: string, vars: Record<string, string>) {
  const t = TEMPLATES[template];
  if (!t) throw new Error(`unknown email template ${template}`);
  const address = to.toLowerCase();
  if (await db.emailSuppression.findUnique({ where: { address } })) return;

  const brand = await getBrand();
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? "");
  const lines = t.lines.map(fill);
  const footer = `${brand.brandName}${brand.addressLine ? ` · ${brand.addressLine}` : ""}`;
  const text = [...lines, vars.url ?? "", footer].filter(Boolean).join("\n\n");

  if (env().EMAIL_PROVIDER === "dev") {
    await db.emailMessage.create({ data: { toAddress: address, template, subject: t.subject, body: text, provider: "dev", status: "SENT" } });
    return;
  }
  const html = `<div style="font-family:sans-serif;max-width:32rem;line-height:1.5">${lines.map((l) => `<p>${escape(l)}</p>`).join("")}${
    vars.url ? `<p><a href="${escape(vars.url)}">${escape(t.action ?? "Open")}</a></p>` : ""}<p style="color:#666;font-size:12px">${escape(footer)}</p></div>`;
  const ses = new SESv2Client({ region: env().SES_REGION });
  const res = await ses.send(new SendEmailCommand({
    FromEmailAddress: env().EMAIL_FROM,
    Destination: { ToAddresses: [address] },
    ConfigurationSetName: env().SES_CONFIGURATION_SET,
    Content: { Simple: { Subject: { Data: t.subject }, Body: { Text: { Data: text }, Html: { Data: html } } } },
  }));
  await db.emailMessage.create({ data: { toAddress: address, template, subject: t.subject, body: "", provider: "ses", providerId: res.MessageId, status: "SENT" } });
}
