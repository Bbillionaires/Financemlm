import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations", seed: "npm run db:seed" },
  // `prisma generate` runs at install time, before any database exists.
  datasource: { url: process.env.DATABASE_URL ?? "postgresql://unset:unset@localhost:5432/unset" },
});
