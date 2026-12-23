import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { globSync, readFileSync } from "node:fs";
import pg from "pg";

const base = process.env.TEST_DATABASE_URL ?? "postgresql://app:app@localhost:5432/marketplace_test";

/** Rebuilds the test database from migrations. Refuses anything whose name does not end in _test. */
export default async function setup() {
  const url = new URL(base);
  const name = url.pathname.slice(1);
  if (!name.endsWith("_test")) throw new Error(`refusing to reset database "${name}": the name must end in _test`);
  const admin = new URL(base);
  admin.pathname = "/postgres";
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  const clones = await client.query<{ datname: string }>("SELECT datname FROM pg_database WHERE datname LIKE $1", [`${name}\\_w%`]);
  for (const r of clones.rows) await client.query(`DROP DATABASE "${r.datname}" WITH (FORCE)`);
  // The template is rebuilt only when a migration or seed file changes.
  const inputs = globSync(["prisma/migrations/**/*.sql", "src/server/seed/*.ts", "src/server/catalog/*.ts", "src/server/rules.ts", "src/server/brand.ts", "tests/integration/seed-template.ts"]).sort();
  const hash = createHash("sha256").update(inputs.map((f) => f + readFileSync(f, "utf8")).join("\0")).digest("hex");
  const current = await client.query<{ d: string | null }>("SELECT shobj_description(oid, 'pg_database') AS d FROM pg_database WHERE datname = $1", [name]);
  if (current.rows[0]?.d === hash) return client.end();
  await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await client.query(`CREATE DATABASE "${name}"`);
  const env = { ...process.env, DATABASE_URL: base };
  execFileSync("node_modules/.bin/prisma", [ "migrate", "deploy"], { env, stdio: "pipe" });
  execFileSync("node_modules/.bin/tsx", [ "--conditions=react-server", "tests/integration/seed-template.ts"], {
    env: { ...env, APP_ENV: "test", APP_URL: "http://localhost:3000", BETTER_AUTH_SECRET: "x".repeat(32), SIGNING_SECRET: "y".repeat(32), SCANNER_PROVIDER: "dev-signature" }, stdio: "pipe",
  });
  await client.query(`COMMENT ON DATABASE "${name}" IS '${hash}'`);
  await client.end();
}
