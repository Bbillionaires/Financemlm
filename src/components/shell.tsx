import Link from "next/link";
import type { ReactNode } from "react";
import { signOut } from "@/app/actions/auth";
import { getBrand } from "@/server/brand";
import { can, isStaff, type Actor, type Permission } from "@/server/actor";
import { unreadCount } from "@/server/support";
import { getActor } from "@/server/session";
import { Form } from "./form";
import { NavLink } from "./nav-link";

type Item = { href: string; label: string; need?: Permission };
const CLIENT: Item[] = [{ href: "/client", label: "Overview" }, { href: "/client/applications", label: "Applications" }, { href: "/client/documents", label: "Documents" }, { href: "/client/profile", label: "Profile and privacy" }];
const MEMBER: Item[] = [{ href: "/member", label: "Overview" }, { href: "/member/referrals", label: "Referrals" }, { href: "/member/commissions", label: "Commissions" }, { href: "/member/team", label: "Team" }, { href: "/member/materials", label: "Marketing" }, { href: "/member/training", label: "Agreements" }, { href: "/member/billing", label: "Software plan" }, { href: "/member/settings", label: "My page" }];
const ADMIN: { group: string; items: Item[] }[] = [
  { group: "Work", items: [{ href: "/admin", label: "Overview" }, { href: "/admin/queue", label: "Preparation queue", need: "documents.review" }, { href: "/admin/applications", label: "Applications", need: "clients.read" }, { href: "/admin/clients", label: "Customers", need: "clients.read" }, { href: "/admin/submissions", label: "Submissions", need: "submissions.read" }, { href: "/admin/support", label: "Support", need: "support.manage" }] },
  { group: "Money", items: [{ href: "/admin/reconcile", label: "Reconcile", need: "finance.read" }, { href: "/admin/commissions", label: "Commissions", need: "finance.read" }, { href: "/admin/payouts", label: "Payouts", need: "finance.read" }, { href: "/admin/compensation", label: "Rules and simulator", need: "finance.read" }, { href: "/admin/billing", label: "Memberships", need: "billing.manage" }] },
  { group: "Setup", items: [{ href: "/admin/members", label: "Members", need: "members.read" }, { href: "/admin/partners", label: "Partners", need: "partners.manage" }, { href: "/admin/products", label: "Products", need: "products.manage" }, { href: "/admin/compliance", label: "Compliance", need: "compliance.propose" }, { href: "/admin/content", label: "Agreements and content", need: "content.manage" }] },
  { group: "System", items: [{ href: "/admin/reports", label: "Exports" }, { href: "/admin/audit", label: "Audit log", need: "audit.read" }, { href: "/admin/integrations", label: "Integrations", need: "integrations.manage" }, { href: "/admin/settings", label: "Settings", need: "settings.manage" }] },
];

const areasOf = (a: Actor) => [...(isStaff(a) ? [{ href: "/admin", label: "Staff" }] : []), ...(a.memberId ? [{ href: "/member", label: "Member" }] : []), ...(a.clientId || a.representedClientIds.length ? [{ href: "/client", label: "Customer" }] : [])];

export async function PortalShell({ actor, area, children }: { actor: Actor; area: "client" | "member" | "admin"; children: ReactNode }) {
  const [brand, unread] = await Promise.all([getBrand(), unreadCount(actor)]);
  const groups = area === "admin" ? ADMIN.map((g) => ({ ...g, items: g.items.filter((i) => !i.need || can(actor, i.need)) })).filter((g) => g.items.length) : [{ group: "", items: area === "client" ? CLIENT : MEMBER }];
  const nav = (
    <nav aria-label="Main" className="grid gap-5 text-[0.95rem]">
      {groups.map((g) => <div key={g.group}>{g.group && <p className="mb-1 px-3 text-sm text-soft">{g.group}</p>}<ul>{g.items.map((i) => <li key={i.href}><NavLink href={i.href} exact={["/client", "/member", "/admin"].includes(i.href)}>{i.label}</NavLink></li>)}</ul></div>)}
    </nav>
  );
  const areas = areasOf(actor);
  return (
    <>
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
          <Link href="/" className="mr-auto text-lg font-bold tracking-tight">{brand.brandName}</Link>
          {areas.length > 1 && <nav aria-label="Areas" className="flex gap-4 text-sm">{areas.map((a) => <Link key={a.href} href={a.href} aria-current={a.href === `/${area}` ? "true" : undefined} className="link aria-[current]:font-bold aria-[current]:no-underline">{a.label}</Link>)}</nav>}
          <Link href="/notifications" className="link text-sm">Notices{unread > 0 && <span className="ml-1 rounded-full bg-accent px-1.5 text-white" aria-label={`${unread} unread`}>{unread}</span>}</Link>
          <Link href="/support" className="link text-sm">Help</Link>
          <Link href="/account" className="link text-sm">Account</Link>
          <Form action={signOut} submit="Sign out" tone="quiet" small className="contents" />
        </div>
      </header>
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-6 sm:px-6 lg:grid-cols-[13rem_minmax(0,1fr)] lg:py-10">
        <aside className="max-lg:hidden">{nav}</aside>
        <details className="rounded-md border border-line lg:hidden"><summary className="px-4 py-3 font-semibold">Menu</summary><div className="border-t border-line py-3">{nav}</div></details>
        <main id="main" className="min-w-0 pb-16">{children}</main>
      </div>
    </>
  );
}

export async function PublicShell({ children }: { children: ReactNode }) {
  const [b, actor] = await Promise.all([getBrand(), getActor()]);
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-line">
        <div className="wrap flex flex-wrap items-center gap-x-6 gap-y-1 py-3">
          <Link href="/" className="mr-auto text-lg font-bold tracking-tight">{b.brandName}</Link>
          <nav aria-label="Main" className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[0.95rem]">
            <Link className="py-2 hover:underline" href="/products">Funding types</Link><Link className="py-2 hover:underline" href="/membership">For referring members</Link>
            {actor ? <Link className="btn btn-quiet btn-small" href="/dashboard">Your account</Link> : <Link className="btn btn-quiet btn-small" href="/login">Sign in</Link>}
          </nav>
        </div>
      </header>
      <main id="main" className="flex-1">{children}</main>
      <footer className="mt-16 border-t border-line bg-wash py-8 text-sm text-soft">
        <div className="wrap grid gap-4 md:grid-cols-[2fr_1fr]">
          <div className="max-w-2xl space-y-2">
            <p>{b.brandName} is a referral service, not a lender. Funding partners make their own decisions and set their own terms. Approval is never guaranteed. We never charge a fee to apply.</p>
            <p>{b.legalEntity}{b.addressLine && `, ${b.addressLine}`}. Questions: <a className="link" href={`mailto:${b.supportEmail}`}>{b.supportEmail}</a>{b.supportPhone && ` or ${b.supportPhone}`}</p>
          </div>
          <nav aria-label="Legal" className="flex flex-wrap content-start gap-x-5 gap-y-2 md:justify-end"><Link className="link" href="/legal/terms">Terms</Link><Link className="link" href="/legal/privacy">Privacy</Link></nav>
        </div>
      </footer>
    </div>
  );
}
