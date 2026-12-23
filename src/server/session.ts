import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { notFound as missing, redirect } from "next/navigation";
import { env } from "@/lib/env";
import { hashIp } from "@/lib/crypto";
import { auth } from "./auth";
import { can, isStaff, loadActor, type Actor, type Permission } from "./actor";
import { AppError, forbidden } from "@/lib/errors";

export const getSession = cache(async () => auth().api.getSession({ headers: await headers() }));

export const getActor = cache(async (): Promise<Actor | null> => {
  const s = await getSession();
  return s ? loadActor(s.user.id) : null;
});

export async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get("cf-connecting-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
}
export const clientIpHash = async () => hashIp(await clientIp());

const staffNeedsMfa = async () => env().REQUIRE_STAFF_MFA && !(await getSession())?.user.twoFactorEnabled;

/** For server actions and route handlers: throws instead of redirecting. Staff roles are inert until MFA is enrolled. */
export async function currentActor(): Promise<Actor> {
  const actor = await getActor();
  if (!actor) throw forbidden("Please sign in again.");
  if (isStaff(actor) && (await staffNeedsMfa())) return { ...actor, roles: [] };
  return actor;
}

export async function requireUserPage(returnTo?: string): Promise<Actor> {
  const actor = await getActor();
  if (!actor) redirect(`/login${returnTo ? `?next=${encodeURIComponent(returnTo)}` : ""}`);
  return actor;
}
export async function clientPage() {
  const a = await requireUserPage("/client");
  if (!a.clientId && !a.representedClientIds.length) redirect("/dashboard");
  return a;
}
export async function memberPage(): Promise<Actor & { memberId: string }> {
  const a = await requireUserPage("/member");
  if (!a.memberId) redirect("/dashboard");
  return a as Actor & { memberId: string };
}
export async function staffPage(permission?: Permission) {
  const a = await requireUserPage("/admin");
  if (!isStaff(a)) redirect("/dashboard");
  if (await staffNeedsMfa()) redirect("/account/security?required=1");
  if (permission && !can(a, permission)) redirect("/admin?denied=1");
  return a;
}

/** For pages: a record that is missing or not theirs looks the same, a plain 404. */
export async function orNotFound<T>(p: Promise<T>): Promise<T> {
  try { return await p; } catch (e) { if (e instanceof AppError && [403, 404].includes(e.status)) missing(); throw e; }
}
