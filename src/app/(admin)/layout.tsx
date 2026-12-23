import type { ReactNode } from "react";
import { PortalShell } from "@/components/shell";
import { staffPage } from "@/server/session";
export default async function Layout({ children }: { children: ReactNode }) { return <PortalShell actor={await staffPage()} area="admin">{children}</PortalShell>; }
