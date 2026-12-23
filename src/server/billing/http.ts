import "server-only";

/** JSON call with a timeout. Provider response bodies are never put in the error, because they can hold personal data. */
export async function call<T>(label: string, url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000), redirect: "error" });
  if (!res.ok) throw new Error(`${label} failed with HTTP ${res.status}`);
  return (res.status === 204 ? {} : await res.json()) as T;
}
export const dollars = (cents: bigint) => `${cents / 100n}.${(cents % 100n).toString().padStart(2, "0")}`;
