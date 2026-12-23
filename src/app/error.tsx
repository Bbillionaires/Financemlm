"use client";
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <main id="main" className="wrap max-w-xl! py-16"><h1 className="text-3xl font-bold">This page could not load</h1><p className="mt-3">Nothing you entered elsewhere was changed. Try again, and if it keeps happening tell support this reference: <strong>{error.digest ?? "none"}</strong>.</p><p className="mt-6 flex gap-3"><button className="btn btn-primary" onClick={reset}>Try again</button><a className="btn btn-quiet" href="/dashboard">Go to your account</a></p></main>;
}
