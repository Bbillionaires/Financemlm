import { createServer, type AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { inspect } from "@/server/documents/inspect";
import { clamdScan } from "@/server/documents/scanner";
import { newStorageKey, S3Storage } from "@/server/storage";
import { office, pdf } from "../files";

const reason = (b: Buffer, n: string) => { const r = inspect(b, n); return r.ok ? r.mime : r.reason; };

describe("file inspection", () => {
  it("accepts genuine files", () => {
    expect(reason(pdf(), "a.pdf")).toBe("application/pdf");
    expect(reason(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), "a.JPG")).toBe("image/jpeg");
    expect(reason(office(), "a.xlsx")).toMatch(/spreadsheetml/);
    expect(reason(office({}, "word/document.xml"), "a.docx")).toMatch(/wordprocessingml/);
    expect(reason(Buffer.from("a,b\n1,2"), "a.csv")).toBe("text/csv");
  });
  it.each([
    ["an executable named pdf", Buffer.from("MZ\x90"), "a.pdf"], ["html named csv", Buffer.from("<html>"), "a.csv"], ["a docx named xlsx", office({}, "word/document.xml"), "a.xlsx"],
    ["png bytes named jpg", Buffer.from([0x89, 0x50, 0x4e, 0x47]), "a.jpg"],
  ])("rejects %s", (_n, b, name) => expect(reason(b, name)).toMatch(/do not match/));
  it("rejects types, macros, scripts and bombs", () => {
    expect(reason(Buffer.from("MZ"), "a.exe")).toMatch(/not accepted/);
    expect(reason(office({ "xl/vbaProject.bin": new Uint8Array(4) }), "a.xlsx")).toMatch(/macros/);
    expect(reason(pdf("/OpenAction<</S/JavaScript>>\n<</S/JavaScript>>"), "a.pdf")).toMatch(/scripts/);
    expect(reason(pdf("<</S/J#61vaScript>>"), "a.pdf")).toMatch(/scripts/);
    expect(reason(office({ "xl/big.xml": new Uint8Array(12 * 1024 * 1024) }), "a.xlsx")).toMatch(/unsafe size/);
  });
  it("ignores byte patterns inside PDF streams", () => expect(reason(pdf("\nstream\nxx/JS yy\nendstream"), "a.pdf")).toBe("application/pdf"));
});

describe("clamd client", () => {
  const fake = async (reply: string | null) => {
    let received = 0;
    const server = createServer((s) => { s.on("data", (d) => { received += d.length; if (d.subarray(-4).equals(Buffer.alloc(4))) { if (reply === null) s.destroy(); else s.end(reply); } }); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    return { port: (server.address() as AddressInfo).port, close: () => server.close(), received: () => received };
  };
  it("reads clean and infected verdicts over INSTREAM", async () => {
    const ok = await fake("stream: OK\0");
    const data = Buffer.alloc(150_000, 1);
    expect(await clamdScan(data, "127.0.0.1", ok.port)).toMatchObject({ clean: true });
    expect(ok.received()).toBe(10 + data.length + 3 * 4 + 4);
    const bad = await fake("stream: Win.Test FOUND\0");
    expect(await clamdScan(data, "127.0.0.1", bad.port)).toMatchObject({ clean: false, signature: "Win.Test" });
    ok.close(); bad.close();
  });
  it("never treats an error, odd reply or refusal as clean", async () => {
    for (const r of ["INSTREAM size limit exceeded. ERROR", "", null]) { const s = await fake(r); await expect(clamdScan(Buffer.from("x"), "127.0.0.1", s.port)).rejects.toThrow(); s.close(); }
    await expect(clamdScan(Buffer.from("x"), "127.0.0.1", 1)).rejects.toThrow();
  });
});

describe("S3 links", () => {
  it("signs size and encryption, separates restricted files, and expires", async () => {
    vi.stubEnv("AWS_ACCESS_KEY_ID", "AKIAEXAMPLE"); vi.stubEnv("AWS_SECRET_ACCESS_KEY", "example");
    const { env } = await import("@/lib/env");
    Object.assign(env(), { S3_BUCKET: "std-bucket", S3_RESTRICTED_BUCKET: "restricted-bucket" });
    const s = new S3Storage();
    const up = new URL((await s.uploadTicket(newStorageKey("SENSITIVE"), 1234, "application/pdf")).url);
    expect(up.host).toContain("std-bucket");
    expect(up.searchParams.get("X-Amz-SignedHeaders")).toContain("content-length");
    expect(up.searchParams.get("X-Amz-SignedHeaders")).toContain("x-amz-server-side-encryption");
    const down = new URL(await s.downloadUrl(newStorageKey("RESTRICTED"), { fileName: 'a"\r\n.pdf', mime: "application/pdf", inline: false }));
    expect(down.host).toContain("restricted-bucket");
    expect(down.searchParams.get("X-Amz-Expires")).toBe("60");
    expect(down.searchParams.get("response-content-disposition")).toBe('attachment; filename="a___.pdf"');
    Object.assign(env(), { S3_ENDPOINT: "https://store.test", S3_RESTRICTED_ACCESS_KEY_ID: "RESTRICTEDKEY", S3_RESTRICTED_SECRET_ACCESS_KEY: "other" });
    const own = new S3Storage(), hidden = new URL((await own.uploadTicket(newStorageKey("RESTRICTED"), 1, "application/pdf")).url);
    expect(hidden.host).toBe("restricted-bucket.store.test");
    expect(hidden.searchParams.get("X-Amz-Credential")).toContain("RESTRICTEDKEY");
    expect((await own.uploadTicket(newStorageKey("SENSITIVE"), 1, "application/pdf")).url).toContain("AKIAEXAMPLE");
    await expect(s.downloadUrl("../../etc/passwd", { fileName: "x", mime: "x", inline: false })).rejects.toThrow();
  });
});
