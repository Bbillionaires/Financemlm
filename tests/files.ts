import { strToU8, zipSync } from "fflate";

export const pdf = (body = "page") => Buffer.from(`%PDF-1.4\n1 0 obj\n<</Type/Catalog>>\nendobj\n% ${body}\ntrailer<</Root 1 0 R>>\n%%EOF`);
export const EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$" + "EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";
export const office = (extra: Record<string, Uint8Array> = {}, root = "xl/workbook.xml") =>
  Buffer.from(zipSync({ "[Content_Types].xml": strToU8("<Types/>"), [root]: strToU8("<x/>"), ...extra }));
