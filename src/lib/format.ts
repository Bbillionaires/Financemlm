const day = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "America/New_York" });
const time = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/New_York" });
const calendar = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
export const formatDay = (d: Date | null | undefined) => (d ? day.format(d) : "–");
export const formatTime = (d: Date | null | undefined) => (d ? time.format(d) : "–");
/** For date-only columns, which must not shift with the time zone. */
export const formatDate = (d: Date | null | undefined) => (d ? calendar.format(d) : "–");
export const label = (s: string) => { if (s === "PAYPAL") return "PayPal"; const t = s.toLowerCase().replaceAll("_", " "); return t.charAt(0).toUpperCase() + t.slice(1); };

export const STATES: Record<string, string> = { AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming" };

/** Only paths on this site. Blocks open redirects such as //evil.test and /\evil.test. */
export const safePath = (p: string | null | undefined, fallback = "/dashboard") => (p && /^\/(?![/\\])[\w\-./?=&%]*$/.test(p) ? p : fallback);

export type Query = Record<string, string | string[] | undefined>;
export const one = (q: Query, k: string) => { const v = q[k]; const s = (Array.isArray(v) ? v[0] : v)?.trim(); return s || undefined; };
export const pageOf = (q: Query) => Math.min(10_000, Math.max(1, Math.trunc(Number(one(q, "page"))) || 1));
export const pick = <T extends string>(v: string | undefined, allowed: readonly T[]) => allowed.find((a) => a === v);
export const dateOf = (q: Query, k: string) => { const v = one(q, k); return v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? new Date(`${v}T00:00:00Z`) : undefined; };
