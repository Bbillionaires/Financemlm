import type { ReactNode } from "react";
import { PortalShell } from "@/components/shell";
import { isStaff } from "@/server/actor";
import { requireUserPage } from "@/server/session";
export default async function Layout({ children }: { children: ReactNode }) {
  const a = await requireUserPage();
  return <PortalShell actor={a} area={isStaff(a) ? "admin" : a.memberId ? "member" : "client"}>{children}</PortalShell>;
}
