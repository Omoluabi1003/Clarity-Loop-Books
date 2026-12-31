"use client";

import { BrandMark } from "@/components/BrandMark";
import { LockKeyhole, UserRound, X } from "@/lib/icons";
import { FormEvent, useEffect, useState } from "react";
import type { CodeSession } from "@/lib/code-session";

type Props = {
  onClose: () => void;
  onSignedIn: (session: CodeSession, notice?: string) => void;
  /** A plain note shown at the top, for example why the full studio needs a code. */
  notice?: string;
  dismissible?: boolean;
};

const CODE_BUY_URL = "https://buy.stripe.com/14A4gB4xrgpW8P5bNR3gk02";

/** Group the code as the author types: CL-XXXX-XXXX, forgiving of spaces and small letters. */
export function formatCodeInput(value: string): string {
  const compact = value.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^CL/, "").slice(0, 8);
  if (!compact) return "";
  const first = compact.slice(0, 4);
  const second = compact.slice(4);
  return second ? `CL-${first}-${second}` : `CL-${first}`;
}

// The token's code needs no special handling in this box any more:
// the token shows a code in this box's own shape (CL-XXXX-XXXX, 8
// alphanumeric characters), so the ordinary field, the ordinary
// formatter and the ordinary submit carry it, and the server tells
// it apart from an issued code by checking issued codes first
// (Paul, 2026-12-31: the token is alphanumeric, in the app's own
// shape). The digit-run handling that used to live here served the
// token's old 6-digit shape and went away with it.

export function AuthDialog({ onClose, onSignedIn, notice, dismissible = true }: Props) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [mode, setMode] = useState<"code" | "token">("code");
  const [tokenCode, setTokenCode] = useState("");

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (dismissible && event.key === "Escape") onClose(); };
    const previousBodyOverflow = document.body.style.overflow;
    document.documentElement.classList.add("auth-modal-open");
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("keydown", closeOnEscape);
      document.documentElement.classList.remove("auth-modal-open");
      document.body.style.overflow = previousBodyOverflow;
    };
  }, [dismissible, onClose]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    if (name.trim().length < 2 || code.replace(/[^A-Z0-9]/g, "").length < 10) {
      setError("That name and code do not match our records. Check both and try again.");
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/verify", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: name.trim(), code }),
      });
      const data = (await response.json().catch(() => ({}))) as { name?: string; tier?: CodeSession["tier"]; message?: string; error?: string };
      if (response.ok && data.name && data.tier) {
        onSignedIn({ name: data.name, tier: data.tier }, data.message);
        return;
      }
      // One generic message for every failure, exactly as the server sends it.
      setError(data.error || "That name and code do not match our records. Check both and try again.");
    } catch {
      setError("That name and code do not match our records. Check both and try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const submitToken = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    if (tokenCode.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^CL/, "").length !== 8) {
      setError("That token code does not match. Check the code on the token and try again.");
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/dev-token", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: tokenCode }),
      });
      const data = (await response.json().catch(() => ({}))) as { name?: string; tier?: CodeSession["tier"]; error?: string };
      if (response.ok && data.name && data.tier) {
        onSignedIn({ name: data.name, tier: data.tier });
        return;
      }
      setError(data.error || "That token code does not match. Check the code on the token and try again.");
    } catch {
      setError("That token code does not match. Check the code on the token and try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-overlay" role="presentation" onMouseDown={(event) => { if (dismissible && event.target === event.currentTarget) onClose(); }}>
      <section className="auth-dialog auth-screen signin-screen studio-dark-surface" role="dialog" aria-modal="true" aria-labelledby="auth-title">
        {dismissible && <button className="auth-close" type="button" aria-label="Close account dialog" onClick={onClose}><X size={18} /></button>}
        <div className="auth-brand"><BrandMark /><span><strong>Clarity Loop</strong><small>AI BOOK STUDIO</small></span></div>
        <div className="auth-heading">
          <span className="auth-icon"><LockKeyhole size={20} /></span>
          <p className="eyebrow">YOUR PRIVATE STUDIO</p>
          <h2 id="auth-title">Sign in with your name and your code.</h2>
          <p>Your name and your code. That is the key.</p>
        </div>

        {notice && <p className="auth-notice">{notice}</p>}

        {mode === "code" ? (
        <form onSubmit={submit}>
          <label><span>Name</span><div className="auth-input"><UserRound size={17} /><input autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Your name" /></div></label>
          <label><span>Your code</span><div className="auth-input"><LockKeyhole size={17} /><input autoComplete="off" autoCapitalize="characters" spellCheck={false} value={code} onChange={(event) => setCode(formatCodeInput(event.target.value))} placeholder="CL-XXXX-XXXX" /></div></label>
          <p className="auth-code-help">A code looks like CL-ABCD-2345. Spaces and small letters are fine. Have the token? Type your name and the code the token shows — same shape, and it changes every 30 seconds.</p>
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="auth-submit" type="submit" disabled={submitting}>{submitting ? "Checking your code…" : "Enter your studio"}</button>
        </form>
        ) : (
        <form onSubmit={submitToken}>
          <label><span>Token code</span><div className="auth-input"><LockKeyhole size={17} /><input autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} value={tokenCode} onChange={(event) => setTokenCode(formatCodeInput(event.target.value))} placeholder="CL-XXXX-XXXX" /></div></label>
          <p className="auth-code-help">The code on the token, shaped like CL-XXXX-XXXX. It changes every 30 seconds.</p>
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="auth-submit" type="submit" disabled={submitting}>{submitting ? "Checking your code…" : "Enter your studio"}</button>
        </form>
        )}

        <p className="auth-token-toggle"><button type="button" onClick={() => { setMode(mode === "code" ? "token" : "code"); setError(""); }}>{mode === "code" ? "Sign in with a token code instead" : "Sign in with your name and code instead"}</button></p>

        <p className="auth-quiet">No password to remember, nothing to reset.<br />Your code is yours alone. <strong>Keep it private.</strong></p>

        <div className="auth-code-info">
          <p>No code yet?</p>
          <a className="auth-buy-link" href={CODE_BUY_URL} target="_blank" rel="noreferrer">Get your code</a>
        </div>
        <p className="auth-local-note"><LockKeyhole size={14} /> Your books are saved on this device, in this browser. Keep your details safe.</p>
      </section>
    </div>
  );
}
