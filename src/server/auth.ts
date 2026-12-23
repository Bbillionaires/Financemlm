import "server-only";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins/two-factor";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { sha256 } from "@/lib/crypto";
import { enqueue, kickOutbox } from "./outbox";

function build() {
  const e = env();
  const mail = async (to: string, template: string, url: string) => {
    await enqueue(db, "email.send", `auth:${template}:${sha256(url)}`, { to, template, vars: { url } });
    kickOutbox();
  };
  return betterAuth({
    appName: "Funding Marketplace",
    baseURL: e.APP_URL,
    secret: e.BETTER_AUTH_SECRET,
    trustedOrigins: [e.APP_URL],
    telemetry: { enabled: false },
    database: prismaAdapter(db, { provider: "postgresql" }),
    advanced: {
      database: { generateId: () => randomUUID() },
      useSecureCookies: e.APP_URL.startsWith("https://"),
      // Cloudflare sets this header; Railway's own edge appends x-forwarded-for.
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"] },
    },
    // Registration goes through our own action, which adds Turnstile, consent and attribution.
    disabledPaths: ["/sign-up/email"],
    emailAndPassword: {
      enabled: true, requireEmailVerification: true, autoSignIn: false, minPasswordLength: 12, maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: ({ user, url }) => mail(user.email, "reset", url),
    },
    emailVerification: {
      sendOnSignUp: true, sendOnSignIn: true, autoSignInAfterVerification: true,
      sendVerificationEmail: ({ user, url }) => mail(user.email, "verify", url),
    },
    session: { expiresIn: 60 * 60 * 12, updateAge: 60 * 60, freshAge: 60 * 15 },
    rateLimit: {
      enabled: e.APP_ENV !== "test", storage: "database", modelName: "rateLimit", window: 60, max: 60,
      customRules: { "/sign-in/email": { window: 300, max: 10 }, "/two-factor/*": { window: 300, max: 10 }, "/request-password-reset": { window: 900, max: 5 } },
    },
    plugins: [twoFactor({ issuer: "Funding Marketplace" }), nextCookies()],
  });
}

type Auth = ReturnType<typeof build>;
let instance: Auth | undefined;
export const auth = () => (instance ??= build());
