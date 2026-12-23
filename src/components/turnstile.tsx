"use client";
import Script from "next/script";
import { useCallback, useEffect, useRef } from "react";
type Api = { render: (el: HTMLElement, o: { sitekey: string }) => string; reset: (id: string) => void };
const api = () => (window as unknown as { turnstile?: Api }).turnstile;
/** Tokens work once, so the widget resets after every attempt (`attempt` changes). */
export function Turnstile({ siteKey, nonce, attempt }: { siteKey: string; nonce?: string; attempt?: number }) {
  const box = useRef<HTMLDivElement>(null), id = useRef<string | null>(null);
  const mount = useCallback(() => { if (box.current && !id.current && api()) id.current = api()!.render(box.current, { sitekey: siteKey }); }, [siteKey]);
  useEffect(() => { mount(); }, [mount]);
  useEffect(() => { if (attempt && id.current) api()?.reset(id.current); }, [attempt]);
  return <><Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" nonce={nonce} onReady={mount} /><div ref={box} /></>;
}
