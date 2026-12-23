"use client";
import { useState } from "react";
import { confirmTwoFactor, startTwoFactor } from "@/app/actions/auth";
import { CopyButton, Field, Form } from "./form";
type Setup = { qr: string; secret: string; backupCodes: string[] };
export function TwoFactorSetup() {
  const [s, setS] = useState<Setup>();
  if (!s) return <Form action={startTwoFactor} submit="Continue" className="grid max-w-md gap-4" onDone={(r) => r.data && setS(r.data as Setup)}><Field name="password" label="Your password" type="password" autoComplete="current-password" /></Form>;
  return (
    <div className="grid max-w-2xl gap-6 sm:grid-cols-[12rem_1fr]">
      <img alt="QR code for your authenticator app" className="w-48" src={`data:image/svg+xml;utf8,${encodeURIComponent(s.qr)}`} />
      <div className="grid content-start gap-4"><p>Scan this with your authenticator app, or type the key <code className="break-all">{s.secret}</code>.</p><Form action={confirmTwoFactor} submit="Turn on"><Field name="code" label="Six-digit code from the app" inputMode="numeric" autoComplete="one-time-code" /></Form></div>
      <div className="rounded-md bg-wash p-4 sm:col-span-2"><h2 className="font-bold">Save your backup codes</h2><p className="mb-2">Each one works once if you lose your phone. They are not shown again.</p><p className="mb-3 grid grid-cols-2 gap-x-6 font-mono sm:grid-cols-3">{s.backupCodes.map((c) => <span key={c}>{c}</span>)}</p><CopyButton value={s.backupCodes.join("\n")}>Copy codes</CopyButton></div>
    </div>
  );
}
