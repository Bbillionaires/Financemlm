"use client";
import { createContext, startTransition, useActionState, useContext, useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import type { ActionState, FormAction } from "@/lib/action-state";

const State = createContext<{ state: ActionState | null; pending: boolean }>({ state: null, pending: false });

export function toast(message: string) { window.dispatchEvent(new CustomEvent("app:toast", { detail: message })); }
export function Toaster() {
  const [message, setMessage] = useState("");
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const show = (e: Event) => { setMessage((e as CustomEvent<string>).detail); clearTimeout(timer); timer = setTimeout(() => setMessage(""), 7000); };
    window.addEventListener("app:toast", show);
    return () => { window.removeEventListener("app:toast", show); clearTimeout(timer); };
  }, []);
  return <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4">{message && <p className="rounded-md bg-ink px-4 py-3 font-medium text-white shadow-lg">{message}</p>}</div>;
}

type FormProps = { action: FormAction; children?: ReactNode; submit?: string; hidden?: Record<string, string>; confirm?: string; tone?: "primary" | "quiet" | "danger"; small?: boolean; className?: string; keep?: boolean; label?: string; onDone?: (s: ActionState) => void };

/** Submits through a transition so that typed answers survive a failed attempt. Still works before JavaScript loads. */
export function Form({ action, children, submit, hidden, confirm, tone = "primary", small, className = "grid gap-4", keep, label, onDone }: FormProps) {
  // The first state is used only when the form is sent before JavaScript has loaded.
  const [early, dispatch] = useActionState(action, null);
  const [latest, setLatest] = useState<ActionState | null>(null);
  const [pending, start] = useTransition();
  const state = latest ?? early;
  const ref = useRef<HTMLFormElement>(null);
  const seen = useRef(0);
  useEffect(() => {
    if (!state || state.at === seen.current) return;
    seen.current = state.at;
    if (state.ok && !keep) ref.current?.reset();
    if (state.fields) ref.current?.querySelector<HTMLElement>(`[name="${CSS.escape(Object.keys(state.fields)[0]!)}"]`)?.focus();
    onDone?.(state);
  }, [state, keep, onDone]);
  return (
    <form ref={ref} action={dispatch} className={className} aria-label={label} noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (pending || (confirm && !window.confirm(confirm))) return;
        const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
        start(async () => {
          const result = await action(state, data);
          // Announced here because a successful action often removes its own form from the page.
          if (result?.ok) toast(result.ok);
          startTransition(() => setLatest(result));
        });
      }}>
      {Object.entries(hidden ?? {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <State value={{ state, pending }}>
        {children}
        {state?.error && <p role="alert" className="rounded-md border-l-4 border-bad bg-bad/5 px-3 py-2 text-bad">{state.error}</p>}
        {submit && <div><Submit tone={tone} small={small}>{submit}</Submit></div>}
      </State>
    </form>
  );
}
export function Submit({ children, tone = "primary", small, name, value }: { children: ReactNode; tone?: "primary" | "quiet" | "danger"; small?: boolean; name?: string; value?: string }) {
  const { pending } = useContext(State);
  return <button type="submit" name={name} value={value} aria-disabled={pending} className={`btn btn-${tone} ${small ? "btn-small" : ""} ${pending ? "opacity-60" : ""}`}>{pending ? "Working…" : children}</button>;
}

type FieldProps = {
  name: string; label: string; type?: string; hint?: ReactNode; required?: boolean; defaultValue?: string | number; options?: readonly (string | { value: string; label: string })[]; rows?: number; placeholder?: string;
  autoComplete?: string; inputMode?: "numeric" | "decimal" | "tel" | "email"; maxLength?: number; accept?: string; error?: string; hideLabel?: boolean; onChange?: (value: string) => void; empty?: string; form?: string;
};
export function Field({ name, label, type = "text", hint, required = true, defaultValue, options, rows, error, hideLabel, onChange, empty = "Choose…", ...rest }: FieldProps) {
  const id = useId();
  const { state } = useContext(State);
  const problem = error ?? state?.fields?.[name];
  const described = [hint && `${id}-h`, problem && `${id}-e`].filter(Boolean).join(" ") || undefined;
  const shared = { id, name, required, defaultValue, "aria-invalid": Boolean(problem), "aria-describedby": described, className: "input" } as const;
  return (
    <div className="grid content-start gap-1">
      <label htmlFor={id} className={hideLabel ? "sr-only" : "font-semibold"}>{label}{!required && !hideLabel && <span className="font-normal text-soft"> (optional)</span>}</label>
      {hint && <p id={`${id}-h`} className="text-sm text-soft">{hint}</p>}
      {options ? (
        <select {...shared} onChange={(e) => onChange?.(e.target.value)}>
          {defaultValue === undefined && <option value="">{empty}</option>}
          {options.map((o) => { const x = typeof o === "string" ? { value: o, label: o } : o; return <option key={x.value} value={x.value}>{x.label}</option>; })}
        </select>
      ) : rows ? <textarea {...shared} {...rest} rows={rows} onChange={(e) => onChange?.(e.target.value)} />
        : <input {...shared} {...rest} type={type} onChange={(e) => onChange?.(e.target.value)} />}
      {problem && <p id={`${id}-e`} className="text-sm font-medium text-bad">{problem}</p>}
    </div>
  );
}
export function Check({ name, label, defaultChecked, value = "on", hint, onChange, error }: { name: string; label: ReactNode; defaultChecked?: boolean; value?: string; hint?: string; onChange?: (v: boolean) => void; error?: string }) {
  const { state } = useContext(State);
  const id = useId();
  const problem = error ?? state?.fields?.[name];
  return (
    <div>
      <label className="flex min-h-9 items-start gap-3 py-1"><input type="checkbox" name={name} value={value} defaultChecked={defaultChecked} aria-invalid={Boolean(problem)} aria-describedby={problem ? id : undefined} onChange={(e) => onChange?.(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-brand" /><span>{label}{hint && <span className="block text-sm text-soft">{hint}</span>}</span></label>
      {problem && <p id={id} className="text-sm font-medium text-bad">{problem}</p>}
    </div>
  );
}
export function CopyButton({ value, children }: { value: string; children: ReactNode }) {
  return <button type="button" className="btn btn-quiet btn-small" onClick={() => navigator.clipboard.writeText(value).then(() => toast("Copied."), () => toast("Copying is blocked. Select the text instead."))}>{children}</button>;
}
