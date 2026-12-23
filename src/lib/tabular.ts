import { XMLParser } from "fast-xml-parser";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import Papa from "papaparse";
import { readZipDirectory } from "@/server/documents/inspect";
import { AppError } from "./errors";

export type Table = { columns: string[]; rows: Record<string, string>[] };
const normalize = (h: string) => h.trim().toLowerCase().replace(/[\s-]+/g, "_");

function toTable(matrix: string[][]): Table {
  const [head, ...body] = matrix;
  const columns = (head ?? []).map(normalize);
  return { columns, rows: body.filter((r) => r.some((c) => c.trim())).map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i] ?? ""]))) };
}

export function parseTable(data: Buffer, fileName: string): Table {
  if (/\.xlsx$/i.test(fileName)) return toTable(readXlsx(data));
  if (!/\.csv$/i.test(fileName)) throw new AppError("Upload a CSV or XLSX file.");
  const parsed = Papa.parse<string[]>(data.toString("utf8").replace(/^\uFEFF/, ""), { skipEmptyLines: true });
  if (parsed.errors.some((e) => e.type === "Quotes")) throw new AppError("The CSV has unbalanced quotes.");
  return toTable(parsed.data);
}

const asArray = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
type XmlText = string | { "#text"?: string } | undefined;
const textOf = (t: XmlText) => (typeof t === "string" ? t : (t?.["#text"] ?? ""));
type XmlString = { t?: XmlText; r?: { t?: XmlText } | { t?: XmlText }[] };
const stringOf = (s: XmlString | undefined) => (s?.r ? asArray(s.r).map((r) => textOf(r.t)).join("") : textOf(s?.t));

/** First worksheet, values only. Formulas are never evaluated and entities are never expanded. */
function readXlsx(data: Buffer): string[][] {
  const dir = readZipDirectory(data);
  if (!dir || dir.problem) throw new AppError("The spreadsheet could not be read.");
  const files = unzipSync(data, { filter: (f) => /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/.test(f.name) && f.originalSize < 20 * 1024 * 1024 });
  const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", parseTagValue: false, processEntities: { enabled: true, maxTotalExpansions: 100_000 }, trimValues: false });
  const parse = (name: string) => (files[name] ? xml.parse(strFromU8(files[name])) : null);
  const sheetName = Object.keys(files).filter((n) => n.includes("/sheet")).sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
  if (!sheetName) throw new AppError("The spreadsheet has no worksheet.");
  const shared = asArray<XmlString>(parse("xl/sharedStrings.xml")?.sst?.si).map(stringOf);
  type Cell = { "@r": string; "@t"?: string; v?: XmlText; is?: XmlString };
  return asArray<{ c?: Cell | Cell[] }>(parse(sheetName)?.worksheet?.sheetData?.row).map((row) => {
    const out: string[] = [];
    for (const c of asArray(row.c)) {
      const letters = /^[A-Z]+/.exec(c["@r"] ?? "")?.[0] ?? "A";
      const col = [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1;
      if (col > 100) continue;
      while (out.length < col) out.push("");
      const v = textOf(c.v);
      out[col] = c["@t"] === "s" ? (shared[Number(v)] ?? "") : c["@t"] === "inlineStr" ? stringOf(c.is) : v;
    }
    return out;
  });
}

/** Stops a spreadsheet program from running text that starts like a formula. Plain numbers are left alone. */
const defuse = (v: string) => (/^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : v);

export const toCsv = (columns: string[], rows: string[][]) => "\uFEFF" + Papa.unparse([columns, ...rows].map((r) => r.map(defuse)));

const esc = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const columnName = (i: number): string => (i < 26 ? "" : columnName(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));

export function toXlsx(columns: string[], rows: string[][]): Uint8Array {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const cell = (v: string, r: number, c: number) => {
    const ref = `${columnName(c)}${r + 1}`;
    return r > 0 && /^-?\d{1,15}(\.\d{1,2})?$/.test(v) && !/^-?0\d/.test(v) ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  };
  const sheet = [columns, ...rows].map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cell(v, r, c)).join("")}</row>`).join("");
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", pkg = "http://schemas.openxmlformats.org/package/2006";
  return zipSync({
    "[Content_Types].xml": strToU8(`${head}<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
    "_rels/.rels": strToU8(`${head}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(`${head}<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="Export" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`${head}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    "xl/worksheets/sheet1.xml": strToU8(`${head}<worksheet xmlns="${main}"><sheetData>${sheet}</sheetData></worksheet>`),
  });
}
