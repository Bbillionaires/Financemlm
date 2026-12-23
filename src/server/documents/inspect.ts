/** Decides what a file really is from its bytes, and rejects active content. Pure and synchronous. */

export const ACCEPTED = {
  "application/pdf": [".pdf"], "image/jpeg": [".jpg", ".jpeg"], "image/png": [".png"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"], "text/csv": [".csv"],
} as const;
export type AcceptedMime = keyof typeof ACCEPTED;
export const ACCEPT_ATTRIBUTE = Object.values(ACCEPTED).flat().join(",");

export type Inspection = { ok: true; mime: AcceptedMime } | { ok: false; reason: string };
const reject = (reason: string): Inspection => ({ ok: false, reason });

export const extensionOf = (name: string) => /\.[a-z0-9]+$/i.exec(name)?.[0].toLowerCase() ?? "";
export const mimeForName = (name: string): AcceptedMime | null => {
  const ext = extensionOf(name);
  return (Object.keys(ACCEPTED) as AcceptedMime[]).find((m) => (ACCEPTED[m] as readonly string[]).includes(ext)) ?? null;
};

const LIMITS = { entries: 2000, uncompressed: 300 * 1024 * 1024, ratio: 200 };

type ZipSummary = { names: string[]; problem?: string };
/** Reads only the central directory. Nothing is decompressed, so a bomb is measured without going off. */
export function readZipDirectory(b: Buffer): ZipSummary | null {
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--) if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return null;
  const count = b.readUInt16LE(eocd + 10);
  let p = b.readUInt32LE(eocd + 16);
  if (count === 0xffff || p === 0xffffffff || count > LIMITS.entries) return { names: [], problem: "archive is too large" };
  const names: string[] = [];
  let packed = 0, unpacked = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > b.length || b.readUInt32LE(p) !== 0x02014b50) return null;
    if (b.readUInt16LE(p + 8) & 1) return { names, problem: "file is password protected" };
    packed += b.readUInt32LE(p + 20);
    unpacked += b.readUInt32LE(p + 24);
    const n = b.readUInt16LE(p + 28);
    names.push(b.toString("utf8", p + 46, p + 46 + n));
    p += 46 + n + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  if (unpacked > LIMITS.uncompressed || (unpacked > 10 * 1024 * 1024 && unpacked / Math.max(1, packed) > LIMITS.ratio)) return { names, problem: "file expands to an unsafe size" };
  return { names };
}

/** Text outside stream bodies. Compressed page data can contain "/JS" by chance, so it must not be searched. */
function pdfStructure(b: Buffer): string {
  const parts: string[] = [];
  let at = 0;
  for (;;) {
    const start = b.indexOf("stream", at);
    if (start < 0) break;
    parts.push(b.toString("latin1", at, start));
    const end = b.indexOf("endstream", start + 6);
    if (end < 0) { at = start + 6; break; }
    at = end + 9;
  }
  parts.push(b.toString("latin1", at));
  return parts.join(" ");
}

export function inspect(b: Buffer, fileName: string): Inspection {
  const expected = mimeForName(fileName);
  if (!expected) return reject("This file type is not accepted.");
  if (!b.length) return reject("The file is empty.");
  const starts = (...bytes: number[]) => bytes.every((x, i) => b[i] === x);
  const mismatch = () => reject("The file's contents do not match its name.");

  switch (expected) {
    case "application/pdf": {
      if (b.subarray(0, 1024).indexOf("%PDF-") < 0) return mismatch();
      const text = pdfStructure(b).replace(/#([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
      if (/\/(JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA)\b/.test(text)) return reject("PDFs with scripts or attachments are not accepted. Print it to a new PDF and upload that.");
      return { ok: true, mime: expected };
    }
    case "image/jpeg": return starts(0xff, 0xd8, 0xff) ? { ok: true, mime: expected } : mismatch();
    case "image/png": return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) ? { ok: true, mime: expected } : mismatch();
    case "text/csv": {
      if (b.includes(0)) return mismatch();
      try { new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { return reject("Save the CSV as UTF-8 and try again."); }
      return /^\s*(<|MZ|#!)/.test(b.toString("latin1", 0, 64)) ? mismatch() : { ok: true, mime: expected };
    }
    default: {
      if (!starts(0x50, 0x4b, 0x03, 0x04)) return mismatch();
      const zip = readZipDirectory(b);
      if (!zip) return reject("The file is damaged.");
      if (zip.problem) return reject(`This ${zip.problem}.`.replace("This file", "The file").replace("This archive", "The archive"));
      if (zip.names.some((n) => /vbaProject|\.bin$|activeX|\/embeddings\/|\.exe$|\.dll$/i.test(n))) return reject("Office files with macros or embedded objects are not accepted.");
      const root = expected.includes("wordprocessing") ? "word/document.xml" : "xl/workbook.xml";
      return zip.names.includes("[Content_Types].xml") && zip.names.includes(root) ? { ok: true, mime: expected } : mismatch();
    }
  }
}
