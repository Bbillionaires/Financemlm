import "dotenv/config";
import { db } from "@/lib/db";
import { resetTwoStep } from "@/server/roles";
/** Usage: npm run staff:reset-two-step -- person@example.com. Confirm who they are by phone first. */
const email = process.argv[2];
if (!email) { console.error("Give the person's email."); process.exit(1); }
resetTwoStep(email).then(() => console.log("Two-step sign-in reset. They set it up again at the next sign-in.")).then(() => db.$disconnect()).then(() => process.exit(0), (e) => { console.error((e as Error).message); process.exit(1); });
