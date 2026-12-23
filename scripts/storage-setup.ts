import "dotenv/config";
import { env } from "@/lib/env";
import { S3Storage } from "@/server/storage";
/** Allows browser uploads from APP_URL. Needs a key that may change bucket settings, so on AWS set CORS by hand instead. */
new S3Storage().allowUploadsFrom(new URL(env().APP_URL).origin).then(
  () => console.log("Storage accepts uploads from this site."),
  (e) => { console.error(`Storage setup failed: ${(e as Error).name}`); process.exit(1); },
);
