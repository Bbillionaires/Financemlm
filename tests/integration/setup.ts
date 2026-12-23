import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll } from "vitest";

const template = new URL(process.env.DATABASE_URL!);
const name = template.pathname.slice(1);
const clone = `${name}_w${randomBytes(5).toString("hex")}`;
const adminUrl = new URL(template);
adminUrl.pathname = "/postgres";

const admin = new pg.Client({ connectionString: adminUrl.toString() });
await admin.connect();
// CREATE DATABASE ... TEMPLATE needs exclusive use of the template, so parallel files take turns.
await admin.query("SELECT pg_advisory_lock(727001)");
try { await admin.query(`CREATE DATABASE "${clone}" TEMPLATE "${name}"`); } finally { await admin.query("SELECT pg_advisory_unlock(727001)"); }
template.pathname = `/${clone}`;
process.env.DATABASE_URL = template.toString();

afterAll(async () => {
  const { db } = await import("@/lib/db");
  await db.$disconnect();
  await admin.query(`DROP DATABASE IF EXISTS "${clone}" WITH (FORCE)`);
  await admin.end();
});
