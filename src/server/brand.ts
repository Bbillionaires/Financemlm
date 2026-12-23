import "server-only";
import { cache } from "react";
import { db } from "@/lib/db";
import { audit } from "./audit";
import { requirePermission, type Actor } from "./actor";
import { AppError } from "@/lib/errors";

export const FALLBACK_BRAND = {
  id: "", slug: "operator", brandName: "Placeholder Funding Marketplace", legalEntity: "Legal entity not yet configured",
  tagline: "One application. A person who reads it. Funding partners we have vetted.", supportEmail: "support@example.test",
  supportPhone: null as string | null, addressLine: null as string | null, primaryColor: "#1f4d3f", accentColor: "#b5562b", isPlaceholder: true,
};
export type Brand = typeof FALLBACK_BRAND;

export const getBrand = cache(async (): Promise<Brand> => (await db.organization.findUnique({ where: { slug: "operator" } })) ?? FALLBACK_BRAND);

export async function updateBrand(actor: Actor, input: Omit<Brand, "id" | "slug">) {
  requirePermission(actor, "settings.manage");
  for (const c of [input.primaryColor, input.accentColor]) if (!/^#[0-9a-f]{6}$/i.test(c)) throw new AppError("Colors must look like #1f4d3f.");
  await db.$transaction(async (tx) => {
    const org = await tx.organization.update({ where: { slug: "operator" }, data: input });
    await audit(tx, actor, "settings.brand_changed", "Organization", org.id, { brandName: input.brandName });
  });
}
