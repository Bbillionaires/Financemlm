"use client";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { beginUpload, endUpload } from "@/app/actions/client";

type Target = { clientId: string; applicationId?: string; requestItemId?: string; documentId?: string };
type Row = { id: number; name: string; status: "waiting" | "sending" | "done" | "failed"; percent: number; error?: string; file: File };
let next = 1;

const put = (url: string, headers: Record<string, string>, file: File, progress: (p: number) => void) => new Promise<void>((resolve, reject) => {
  const x = new XMLHttpRequest();
  x.open("PUT", url);
  for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() !== "content-length") x.setRequestHeader(k, v);
  x.upload.onprogress = (e) => e.lengthComputable && progress(Math.round((e.loaded / e.total) * 100));
  x.onload = () => (x.status >= 200 && x.status < 300 ? resolve() : reject(new Error("The upload was refused. Please try again.")));
  x.onerror = () => reject(new Error("The connection dropped. Please try again."));
  x.send(file);
});

export function Uploader({ target, category, categories, accept, maxMb, label = "Add files", multiple = true, small }: { target: Target; category?: string; categories?: { value: string; label: string }[]; accept: string; maxMb: number; label?: string; multiple?: boolean; small?: boolean }) {
  const [rows, setRows] = useState<Row[]>([]), [kind, setKind] = useState(category ?? "");
  const input = useRef<HTMLInputElement>(null), id = useId(), router = useRouter();
  const patch = (rid: number, p: Partial<Row>) => setRows((r) => r.map((x) => (x.id === rid ? { ...x, ...p } : x)));

  async function send(row: Row, cat: string) {
    patch(row.id, { status: "sending", percent: 0, error: undefined });
    try {
      if (row.file.size > maxMb * 1024 * 1024) throw new Error(`Files can be up to ${maxMb} MB.`);
      const start = await beginUpload({ ...target, category: cat, fileName: row.file.name, size: row.file.size });
      if (!start.upload) throw new Error(start.error);
      await put(start.upload.url, start.upload.headers, row.file, (percent) => patch(row.id, { percent }));
      const end = await endUpload(start.versionId!);
      if (end.error) throw new Error(end.error);
      patch(row.id, { status: "done", percent: 100 });
    } catch (e) { patch(row.id, { status: "failed", error: e instanceof Error ? e.message : "The upload failed." }); }
  }
  async function add(files: FileList | null) {
    if (!files?.length || !kind) return;
    const batch: Row[] = [...files].map((file) => ({ id: next++, name: file.name, status: "waiting", percent: 0, file }));
    setRows((r) => [...r.filter((x) => x.status !== "done"), ...batch]);
    if (input.current) input.current.value = "";
    for (const row of batch) await send(row, kind);
    router.refresh();
    // The virus check runs just after the upload, so the list is read again.
    setTimeout(() => router.refresh(), 2500);
  }
  return (
    <div className="grid gap-3" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void add(e.dataTransfer.files); }}>
      <div className="flex flex-wrap items-end gap-3">
        {categories && <label className="grid min-w-56 flex-1 gap-1 font-semibold sm:max-w-xs">Document type<select className="input font-normal" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Choose…</option>{categories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></label>}
        <input ref={input} id={id} type="file" multiple={multiple} accept={accept} disabled={!kind} className="peer sr-only" onChange={(e) => void add(e.target.files)} />
        <label htmlFor={id} className={`btn ${small ? "btn-quiet btn-small" : "btn-primary"} cursor-pointer peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent peer-disabled:cursor-not-allowed peer-disabled:opacity-60`}>{label}</label>
        {categories && !kind && <p className="py-2 text-sm text-soft">Choose a type first.</p>}
      </div>
      {rows.length > 0 && <ul aria-live="polite" className="grid gap-2 text-sm">{rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="min-w-0 truncate font-medium">{r.name}</span>
          {r.status === "sending" && <><progress max={100} value={r.percent} className="h-2 w-32 accent-brand" aria-label={`Uploading ${r.name}`} /><span className="tabular-nums">{r.percent}%</span></>}
          {r.status === "waiting" && <span className="text-soft">Waiting</span>}{r.status === "done" && <span className="font-semibold text-good">Uploaded</span>}
          {r.status === "failed" && <><span className="font-medium text-bad">{r.error}</span><button type="button" className="link" onClick={() => void send(r, kind).then(() => router.refresh())}>Try again</button></>}
        </li>))}</ul>}
    </div>
  );
}
