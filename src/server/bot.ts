import "server-only";
import { headers } from "next/headers";
import { env } from "@/lib/env";
export const botProps = async () => ({ siteKey: env().NEXT_PUBLIC_TURNSTILE_SITE_KEY, nonce: (await headers()).get("x-nonce") ?? undefined });
