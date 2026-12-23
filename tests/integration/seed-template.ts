import { db } from "@/lib/db";
import { openSandboxPilot } from "@/server/seed/demo";
import { seedReference } from "@/server/seed/reference";

seedReference().then(openSandboxPilot).then(() => db.$disconnect()).then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
