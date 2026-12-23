import "server-only";
import { createReadStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutBucketCorsCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomToken, sealToken } from "@/lib/crypto";
import { env } from "@/lib/env";
import type { Sensitivity } from "@/generated/prisma/enums";

export type UploadTicket = { url: string; method: "PUT"; headers: Record<string, string> };
export type DownloadOptions = { fileName: string; mime: string; inline: boolean };

export interface Storage {
  uploadTicket(key: string, size: number, mime: string): Promise<UploadTicket>;
  downloadUrl(key: string, o: DownloadOptions): Promise<string>;
  size(key: string): Promise<number | null>;
  read(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

export const UPLOAD_TTL = 600;
export const DOWNLOAD_TTL = 60;

/** Random keys. The prefix picks the bucket, so restricted files can never land with ordinary ones. */
export const newStorageKey = (s: Sensitivity) => `${s === "RESTRICTED" ? "restricted" : "standard"}/${randomToken(24)}`;
const KEY = /^(standard|restricted)\/[\w-]{20,}$/;
const checkKey = (key: string) => { if (!KEY.test(key)) throw new Error("invalid storage key"); return key; };

const safeName = (n: string) => n.replace(/[^\w.\- ()]/g, "_").slice(0, 150) || "file";
const disposition = (o: DownloadOptions) => `${o.inline ? "inline" : "attachment"}; filename="${safeName(o.fileName)}"`;

/** Development and tests only: env validation refuses it for deployed environments. */
class LocalStorage implements Storage {
  file(key: string) { return path.join(/* turbopackIgnore: true */ process.cwd(), env().LOCAL_STORAGE_DIR, checkKey(key)); }
  async uploadTicket(key: string, size: number, mime: string): Promise<UploadTicket> {
    return { url: `/api/storage/${sealToken("upload", { key: checkKey(key), size }, UPLOAD_TTL)}`, method: "PUT", headers: { "content-type": mime } };
  }
  async downloadUrl(key: string, o: DownloadOptions) {
    return `/api/storage/${sealToken("download", { key: checkKey(key), mime: o.mime, disposition: disposition(o) }, DOWNLOAD_TTL)}`;
  }
  async size(key: string) { return stat(this.file(key)).then((s) => s.size, () => null); }
  async read(key: string) { return readFile(this.file(key)); }
  async remove(key: string) { await rm(this.file(key), { force: true }); }
  async write(key: string, data: Uint8Array) {
    const f = this.file(key);
    await mkdir(path.dirname(f), { recursive: true, mode: 0o700 });
    await writeFile(`${f}.part`, data, { mode: 0o600 });
    await rename(`${f}.part`, f);
  }
  stream(key: string) { return Readable.toWeb(createReadStream(this.file(key))) as ReadableStream; }
}

export class S3Storage implements Storage {
  private standard = this.connect();
  // Stores that give each bucket its own key keep restricted files behind a separate credential.
  private restricted = env().S3_RESTRICTED_ACCESS_KEY_ID
    ? this.connect({ accessKeyId: env().S3_RESTRICTED_ACCESS_KEY_ID!, secretAccessKey: env().S3_RESTRICTED_SECRET_ACCESS_KEY! })
    : this.standard;
  private connect(credentials?: { accessKeyId: string; secretAccessKey: string }) {
    // Checksums only when required: the browser cannot add the SDK's default one, and some compatible stores refuse it.
    return new S3Client({ region: env().S3_REGION, endpoint: env().S3_ENDPOINT, forcePathStyle: env().S3_PATH_STYLE, requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED", ...(credentials && { credentials }) });
  }
  private client(key: string) { return key.startsWith("restricted/") ? this.restricted : this.standard; }
  private at(key: string) { return { Bucket: checkKey(key).startsWith("restricted/") ? env().S3_RESTRICTED_BUCKET! : env().S3_BUCKET!, Key: key }; }
  private encryption() {
    const kms = env().S3_KMS_KEY_ID;
    return kms ? { ServerSideEncryption: "aws:kms" as const, SSEKMSKeyId: kms } : { ServerSideEncryption: "AES256" as const };
  }
  async uploadTicket(key: string, size: number, mime: string): Promise<UploadTicket> {
    const enc = this.encryption();
    const headers: Record<string, string> = { "content-type": mime, "x-amz-server-side-encryption": enc.ServerSideEncryption };
    if ("SSEKMSKeyId" in enc) headers["x-amz-server-side-encryption-aws-kms-key-id"] = enc.SSEKMSKeyId!;
    // Signing content-length and the encryption headers means S3 rejects any other size or an unencrypted write.
    const signed = new Set(["content-length", ...Object.keys(headers)]);
    const url = await getSignedUrl(this.client(key), new PutObjectCommand({ ...this.at(key), ContentLength: size, ContentType: mime, ...enc }), { expiresIn: UPLOAD_TTL, signableHeaders: signed, unhoistableHeaders: signed });
    return { url, method: "PUT", headers };
  }
  async downloadUrl(key: string, o: DownloadOptions) {
    return getSignedUrl(this.client(key), new GetObjectCommand({ ...this.at(key), ResponseContentDisposition: disposition(o), ResponseContentType: o.mime, ResponseCacheControl: "private, no-store" }), { expiresIn: DOWNLOAD_TTL });
  }
  async size(key: string) {
    try {
      return (await this.client(key).send(new HeadObjectCommand(this.at(key)))).ContentLength ?? null;
    } catch (e) {
      if ((e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
      throw e;
    }
  }
  async read(key: string) { return Buffer.from(await (await this.client(key).send(new GetObjectCommand(this.at(key)))).Body!.transformToByteArray()); }
  async remove(key: string) { await this.client(key).send(new DeleteObjectCommand(this.at(key))); }
  /** Lets browsers on this site, and no other, upload with a signed link. Railway buckets do not understand "x-amz-*". */
  async allowUploadsFrom(origin: string) {
    for (const [client, Bucket] of [[this.standard, env().S3_BUCKET!], [this.restricted, env().S3_RESTRICTED_BUCKET!]] as const) {
      await client.send(new PutBucketCorsCommand({ Bucket, CORSConfiguration: { CORSRules: [{ AllowedOrigins: [origin], AllowedMethods: ["PUT"], AllowedHeaders: ["content-type", "x-amz-server-side-encryption", "x-amz-server-side-encryption-aws-kms-key-id"], MaxAgeSeconds: 3600 }] } }));
    }
  }
}

export const localStorage = () => {
  if (env().STORAGE_PROVIDER !== "local") throw new Error("local storage is not enabled");
  return new LocalStorage();
};
let s3: S3Storage | undefined;
export const storage = (): Storage => (env().STORAGE_PROVIDER === "s3" ? (s3 ??= new S3Storage()) : new LocalStorage());
