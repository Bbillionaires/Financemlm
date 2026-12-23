import type { ReactNode } from "react";
import { PortalShell } from "@/components/shell";
import { memberPage } from "@/server/session";
export default async function Layout({ children }: { children: ReactNode }) { return <PortalShell actor={await memberPage()} area="member">{children}</PortalShell>; }
