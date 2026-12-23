import "server-only";
import { z } from "zod";

const blank = (v: unknown) => (v === "" ? undefined : v);
const opt = z.preprocess(blank, z.string().optional());

const schema = z
  .object({
    DATABASE_URL: z.string().min(1),
    APP_URL: z.string().url(),
    APP_ENV: z.enum(["development", "test", "staging", "production"]),
    APP_MODE: z.enum(["sandbox", "live"]).default("sandbox"),
    CLIENT_IP_HEADER: opt,
    BETTER_AUTH_SECRET: z.string().min(32),
    SIGNING_SECRET: z.string().min(32),
    REQUIRE_STAFF_MFA: z.enum(["true", "false"]).default("true").transform((v) => v === "true"),
    STORAGE_PROVIDER: z.enum(["local", "s3"]).default("local"),
    LOCAL_STORAGE_DIR: z.string().default(".data/storage"),
    S3_BUCKET: opt,
    S3_RESTRICTED_BUCKET: opt,
    S3_REGION: z.string().default("us-east-1"),
    S3_KMS_KEY_ID: opt,
    S3_ENDPOINT: opt,
    S3_PATH_STYLE: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
    S3_RESTRICTED_ACCESS_KEY_ID: opt,
    S3_RESTRICTED_SECRET_ACCESS_KEY: opt,
    SCANNER_PROVIDER: z.enum(["clamav", "dev-signature"]).default("clamav"),
    CLAMAV_HOST: opt,
    CLAMAV_PORT: z.coerce.number().default(3310),
    EMAIL_PROVIDER: z.enum(["dev", "ses"]).default("dev"),
    EMAIL_FROM: z.string().default("no-reply@example.test"),
    SES_REGION: z.string().default("us-east-1"),
    SES_CONFIGURATION_SET: opt,
    SES_SNS_TOPIC_ARN: opt,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: opt,
    TURNSTILE_SECRET_KEY: opt,
    SQUARE_ENV: z.enum(["sandbox", "production"]).default("sandbox"),
    SQUARE_ACCESS_TOKEN: opt,
    SQUARE_APPLICATION_ID: opt,
    SQUARE_LOCATION_ID: opt,
    SQUARE_WEBHOOK_SIGNATURE_KEY: opt,
    PAYPAL_ENV: z.enum(["sandbox", "production"]).default("sandbox"),
    PAYPAL_CLIENT_ID: opt,
    PAYPAL_CLIENT_SECRET: opt,
    PAYPAL_WEBHOOK_ID: opt,
  })
  .superRefine((e, ctx) => {
    const deployed = e.APP_ENV === "staging" || e.APP_ENV === "production";
    const need = (ok: unknown, path: string, message: string) => {
      if (!ok) ctx.addIssue({ code: "custom", path: [path], message });
    };
    if (deployed) {
      need(e.REQUIRE_STAFF_MFA, "REQUIRE_STAFF_MFA", "staff MFA cannot be disabled outside development");
      need(e.STORAGE_PROVIDER === "s3", "STORAGE_PROVIDER", "deployed environments must use private S3 storage");
      need(e.SCANNER_PROVIDER === "clamav", "SCANNER_PROVIDER", "deployed environments must use ClamAV");
      need(e.APP_URL.startsWith("https://"), "APP_URL", "deployed environments must use https");
    }
    if (e.STORAGE_PROVIDER === "s3") {
      need(e.S3_BUCKET, "S3_BUCKET", "required for S3 storage");
      need(e.S3_RESTRICTED_BUCKET, "S3_RESTRICTED_BUCKET", "restricted documents need their own bucket");
      need(Boolean(e.S3_RESTRICTED_ACCESS_KEY_ID) === Boolean(e.S3_RESTRICTED_SECRET_ACCESS_KEY), "S3_RESTRICTED_ACCESS_KEY_ID", "set the restricted key and its secret together");
      need(e.S3_BUCKET !== e.S3_RESTRICTED_BUCKET, "S3_RESTRICTED_BUCKET", "must differ from S3_BUCKET");
    }
    if (e.APP_ENV === "production") {
      need(e.EMAIL_PROVIDER === "ses", "EMAIL_PROVIDER", "production must send through SES");
      need(e.TURNSTILE_SECRET_KEY, "TURNSTILE_SECRET_KEY", "required in production");
    }
    if (e.APP_MODE === "live") need(e.APP_ENV === "production", "APP_MODE", "live mode is only valid in production");
    if (e.APP_MODE === "sandbox") {
      need(e.SQUARE_ENV === "sandbox", "SQUARE_ENV", "sandbox mode refuses production processors");
      need(e.PAYPAL_ENV === "sandbox", "PAYPAL_ENV", "sandbox mode refuses production processors");
    }
  });

export type Env = z.infer<typeof schema>;
export const parseEnv = (source: Record<string, string | undefined>) => schema.safeParse(source);

let cached: Env | undefined;
export function env(): Env {
  if (cached) return cached;
  const parsed = parseEnv(process.env);
  if (!parsed.success) {
    // Names and messages only. Never print the values.
    const problems = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  return (cached = parsed.data);
}

export const isDevLike = () => env().APP_ENV === "development" || env().APP_ENV === "test";
