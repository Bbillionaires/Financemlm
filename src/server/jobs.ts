import "server-only";
import { remind } from "./documents/requests";
import { runScan } from "./documents/service";
import { sendEmail } from "./email";
import type { JobKind, JobPayloads } from "./outbox";
import { storage } from "./storage";

type Handlers = { [K in JobKind]?: (payload: JobPayloads[K], attempt: number) => Promise<void> };

export const handlers: Handlers = {
  "email.send": (p) => sendEmail(p.to, p.template, p.vars),
  "document.scan": (p) => runScan(p.versionId),
  "storage.delete": (p) => storage().remove(p.key),
  "request.remind": (p) => remind(p.requestId),
};
