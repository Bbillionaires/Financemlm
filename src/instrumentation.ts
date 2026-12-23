/** Refuses to start with missing or unsafe settings, instead of failing on the first visit. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { env } = await import("@/lib/env");
  try { env(); } catch (e) { console.error((e as Error).message); process.exit(1); }
}
