import "server-only";
import { connect } from "node:net";
import { env } from "@/lib/env";

export type ScanResult = { clean: boolean; scanner: string; signature?: string };

const EICAR = ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"].join("");

/** clamd INSTREAM protocol: length-prefixed chunks, then a zero-length chunk. */
export function clamdScan(data: Buffer, host: string, port: number, timeoutMs = 60_000): Promise<ScanResult> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port });
    const reply: Buffer[] = [];
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error("scanner timed out")));
    socket.on("error", reject);
    socket.on("connect", () => {
      socket.write("zINSTREAM\0");
      for (let i = 0; i < data.length; i += 65_536) {
        const chunk = data.subarray(i, i + 65_536);
        const len = Buffer.alloc(4);
        len.writeUInt32BE(chunk.length);
        socket.write(len);
        socket.write(chunk);
      }
      socket.write(Buffer.alloc(4));
    });
    socket.on("data", (d) => reply.push(d));
    socket.on("end", () => {
      const text = Buffer.concat(reply).toString().replace(/\0/g, "").trim();
      const found = /^stream: (.+) FOUND$/.exec(text);
      if (found) resolve({ clean: false, scanner: "clamav", signature: found[1] });
      else if (text === "stream: OK") resolve({ clean: true, scanner: "clamav" });
      else reject(new Error("scanner returned an unexpected reply"));
    });
  });
}

/** Throws when no verdict is available. The caller leaves the file quarantined and retries: it never fails open. */
export async function scan(data: Buffer): Promise<ScanResult> {
  const e = env();
  if (e.SCANNER_PROVIDER === "dev-signature") {
    const infected = data.includes(EICAR);
    return { clean: !infected, scanner: "dev-signature", signature: infected ? "Eicar-Test-Signature" : undefined };
  }
  if (!e.CLAMAV_HOST) throw new Error("CLAMAV_HOST is not configured");
  return clamdScan(data, e.CLAMAV_HOST, e.CLAMAV_PORT);
}
