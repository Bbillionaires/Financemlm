// The standalone server does not serve static files by itself, and must never carry a copied .env file.
import { cpSync, existsSync, readdirSync, rmSync } from "node:fs";
const out = ".next/standalone";
cpSync(".next/static", `${out}/.next/static`, { recursive: true });
if (existsSync("public")) cpSync("public", `${out}/public`, { recursive: true });
for (const f of readdirSync(out)) if (f.startsWith(".env")) rmSync(`${out}/${f}`);
