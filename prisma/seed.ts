import "dotenv/config";
import { randomToken } from "@/lib/crypto";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { seedDemo } from "@/server/seed/demo";
import { seedReference } from "@/server/seed/reference";

async function main() {
  await seedReference();
  console.log("Reference data ready.");
  if (env().APP_ENV === "production" || process.argv.includes("--reference-only")) return;
  const password = process.env.SEED_PASSWORD || randomToken(12);
  await seedDemo(password);
  console.log(`Demo data ready. Accounts: {admin,finance,intake,compliance,support,agency,pro,basic,free,client}@demo.test`);
  if (!process.env.SEED_PASSWORD) console.log(`Generated password (first seed only): ${password}`);
}
main().then(() => db.$disconnect()).then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
