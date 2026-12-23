"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
export function NavLink({ href, exact, children }: { href: string; exact?: boolean; children: ReactNode }) {
  const p = usePathname();
  const on = exact ? p === href : p === href || p.startsWith(`${href}/`);
  return <Link onClick={(e) => e.currentTarget.closest("details")?.removeAttribute("open")} href={href} aria-current={on ? "page" : undefined} className="block rounded-md px-3 py-2 hover:bg-wash aria-[current]:bg-tint aria-[current]:font-bold aria-[current]:text-brand">{children}</Link>;
}
