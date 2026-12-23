"use server";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import QRCode from "qrcode";
import { AppError } from "@/lib/errors";
import { env } from "@/lib/env";
import { safePath } from "@/lib/format";
import { action, FieldError, publicAction, type Fields } from "@/server/action";
import { isStaff } from "@/server/actor";
import { REF_COOKIE } from "@/server/attribution";
import { audit } from "@/server/audit";
import { auth } from "@/server/auth";
import { verifyTurnstile } from "@/server/integrations";
import { rateLimit } from "@/server/rate-limit";
import { addClientProfile, registerClient, registerMember } from "@/server/registration";
import { clientIp, clientIpHash } from "@/server/session";
import { db } from "@/lib/db";

const authStatus = (e: unknown) => (e as { status?: string; statusCode?: number; body?: { code?: string } });

export const signIn = publicAction(async (f) => {
  const email = f.email(), password = f.secret("password"), next = safePath(f.opt("next"));
  await rateLimit("sign-in-ip", await clientIp(), 30, 900);
  await rateLimit("sign-in", email, 10, 900);
  let result;
  try { result = await auth().api.signInEmail({ body: { email, password }, headers: await headers() }); } catch (e) {
    if (authStatus(e).body?.code === "EMAIL_NOT_VERIFIED") throw new AppError("Confirm your email address first. We have sent you a new link.");
    if (authStatus(e).statusCode && authStatus(e).statusCode! < 500) throw new AppError("That email and password do not match an account.");
    throw e;
  }
  redirect("twoFactorRedirect" in result ? `/two-factor?next=${encodeURIComponent(next)}` : next);
});

export const verifySecondStep = publicAction(async (f) => {
  const code = f.str("code", 40).replace(/\s/g, ""), next = safePath(f.opt("next"));
  await rateLimit("second-step", await clientIp(), 10, 900);
  const h = await headers();
  try {
    if (/^\d{6}$/.test(code)) await auth().api.verifyTOTP({ body: { code }, headers: h });
    else await auth().api.verifyBackupCode({ body: { code }, headers: h });
  } catch { throw new AppError("That code is not right, or it has expired. Try the newest one."); }
  redirect(next);
});

export const signOut = publicAction(async () => { await auth().api.signOut({ headers: await headers() }).catch(() => undefined); redirect("/"); });

const newPassword = (f: Fields) => {
  const p = f.secret("password");
  if (p.length < 12) throw new FieldError("password", "Use at least 12 characters.");
  return p;
};
async function gate(f: Fields) {
  await rateLimit("register", await clientIp(), 10, 3600);
  await verifyTurnstile(f.opt("cf-turnstile-response", 4000) ?? null, await clientIp());
  if (!f.bool("agree")) throw new FieldError("agree", "Please read and accept these first.");
  return { ipHash: await clientIpHash(), referralToken: (await cookies()).get(REF_COOKIE)?.value };
}
const clientFields = (f: Fields) => ({ firstName: f.str("firstName", 60), lastName: f.str("lastName", 60), phone: f.opt("phone", 30), state: f.state(), city: f.opt("city", 80) });
const memberFields = (f: Fields) => ({
  displayName: f.str("displayName", 80), contactPhone: f.opt("contactPhone", 30), entityType: f.oneOf("entityType", ["INDIVIDUAL", "BUSINESS"]), businessName: f.opt("businessName", 120),
  publicSlug: f.str("publicSlug", 40).toLowerCase(), sponsorNumber: f.opt("sponsorNumber", 20),
});

export const registerCustomer = publicAction(async (f) => {
  const profile = clientFields(f), email = f.email(), password = newPassword(f);
  await registerClient({ ...profile, email, password }, await gate(f));
  redirect("/check-email");
});
export const registerReferrer = publicAction(async (f) => {
  const profile = memberFields(f), email = f.email(), password = newPassword(f);
  await registerMember({ ...profile, email, password }, await gate(f));
  redirect("/check-email");
});
export const openCustomerProfile = action(async (actor, f) => {
  if (!f.bool("agree")) throw new FieldError("agree", "Please read and accept these first.");
  await addClientProfile(actor, clientFields(f), { ipHash: await clientIpHash(), referralToken: (await cookies()).get(REF_COOKIE)?.value });
  redirect(safePath(f.opt("next"), "/client"));
});

export const forgotPassword = publicAction(async (f) => {
  const email = f.email();
  await rateLimit("reset", await clientIp(), 5, 900);
  await auth().api.requestPasswordReset({ body: { email, redirectTo: `${env().APP_URL}/reset-password` } }).catch(() => undefined);
  return "If that address has an account, a reset link is on its way.";
});
export const resetPassword = publicAction(async (f) => {
  const password = newPassword(f);
  await rateLimit("reset-use", await clientIp(), 10, 900);
  try { await auth().api.resetPassword({ body: { newPassword: password, token: f.str("token", 200) } }); } catch { throw new AppError("This link has expired or was already used. Ask for a new one."); }
  redirect("/login?reset=1");
});

// ───────── Account security ─────────

export const changePassword = action(async (actor, f) => {
  await rateLimit("password", actor.userId, 5, 900);
  const next = newPassword(f);
  try { await auth().api.changePassword({ body: { currentPassword: f.secret("currentPassword"), newPassword: next, revokeOtherSessions: true }, headers: await headers() }); } catch { throw new FieldError("currentPassword", "That is not your current password."); }
  await audit(db, actor, "account.password_changed", "User", actor.userId);
  return "Password changed. Other devices were signed out.";
});
export const startTwoFactor = action(async (actor, f) => {
  await rateLimit("password", actor.userId, 5, 900);
  const r = await auth().api.enableTwoFactor({ body: { password: f.secret("password") }, headers: await headers() }).catch(() => { throw new FieldError("password", "That is not your current password."); });
  const { totpURI, backupCodes } = r as { totpURI: string; backupCodes: string[] };
  return { data: { qr: await QRCode.toString(totpURI, { type: "svg", margin: 1 }), secret: new URL(totpURI).searchParams.get("secret") ?? "", backupCodes } };
});
export const confirmTwoFactor = action(async (actor, f) => {
  await rateLimit("second-step", actor.userId, 10, 900);
  try { await auth().api.verifyTOTP({ body: { code: f.str("code", 10).replace(/\s/g, "") }, headers: await headers() }); } catch { throw new FieldError("code", "That code is not right. Try the newest one."); }
  await audit(db, actor, "account.two_factor_enabled", "User", actor.userId);
  return "Two-step sign-in is on.";
});
export const stopTwoFactor = action(async (actor, f) => {
  if (isStaff(actor) && env().REQUIRE_STAFF_MFA) throw new AppError("Staff accounts must keep two-step sign-in on.");
  await rateLimit("password", actor.userId, 5, 900);
  try { await auth().api.disableTwoFactor({ body: { password: f.secret("password") }, headers: await headers() }); } catch { throw new FieldError("password", "That is not your current password."); }
  await audit(db, actor, "account.two_factor_disabled", "User", actor.userId);
  return "Two-step sign-in is off.";
});
export const signOutOthers = action(async (actor) => { await auth().api.revokeOtherSessions({ headers: await headers() }); await audit(db, actor, "account.sessions_revoked", "User", actor.userId); return "Other devices were signed out."; });
