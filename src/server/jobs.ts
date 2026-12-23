import "server-only";
import { sendEmail } from "./email";
import type { JobKind, JobPayloads } from "./outbox";

type Handlers = { [K in JobKind]?: (payload: JobPayloads[K], attempt: number) => Promise<void> };

export const handlers: Handlers = {
  "email.send": (p) => sendEmail(p.to, p.template, p.vars),
};
