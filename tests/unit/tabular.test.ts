import { describe, expect, it } from "vitest";
import { parseTable, toCsv, toXlsx } from "@/lib/tabular";

describe("tabular files", () => {
  const cols = ["Line Ref", "amount"], rows = [["A1", "12.50"], ["=cmd|x", "-3"], ["x & <y>", "007"]];
  it("round-trips XLSX including text that looks numeric", () => {
    const t = parseTable(Buffer.from(toXlsx(cols, rows)), "a.xlsx");
    expect(t.columns).toEqual(["line_ref", "amount"]);
    expect(t.rows.map((r) => [r.line_ref, r.amount])).toEqual(rows);
  });
  it("neutralises formulas in CSV but keeps negative numbers", () => {
    const csv = toCsv(cols, rows);
    expect(csv).toContain("'=cmd|x,-3");
    expect(parseTable(Buffer.from(csv), "a.csv").rows).toHaveLength(3);
  });
  it("rejects other files", () => { expect(() => parseTable(Buffer.from("x"), "a.xlsx")).toThrow(/could not be read/); expect(() => parseTable(Buffer.from("x"), "a.txt")).toThrow(); });
});
