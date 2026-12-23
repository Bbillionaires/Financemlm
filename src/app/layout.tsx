import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import type { CSSProperties, ReactNode } from "react";
import { Toaster } from "@/components/form";
import { env } from "@/lib/env";
import { getBrand } from "@/server/brand";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const b = await getBrand();
  return { title: { default: b.brandName, template: `%s | ${b.brandName}` }, description: b.tagline, robots: env().APP_ENV === "production" && env().APP_MODE === "live" ? undefined : { index: false, follow: false } };
}
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { children: ReactNode }) {
  await connection();
  const b = await getBrand();
  return (
    <html lang="en" style={{ "--brand": b.primaryColor, "--accent": b.accentColor } as CSSProperties}>
      <body>
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:bg-white focus:px-4 focus:py-2">Skip to content</a>
        {env().APP_MODE === "sandbox" && <p className="bg-ink px-4 py-1.5 text-center text-sm text-white">Sandbox: use made-up information only. No real applications, charges or payouts.</p>}
        {children}
        <Toaster />
      </body>
    </html>
  );
}
