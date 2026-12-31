"use client";

import { formatCodeInput } from "@/components/AuthDialog";
import { formatTokenCode } from "@/lib/totp-core";
import { tokenCodeOnDevice, totpSecondsRemaining } from "@/lib/totp-client";
import { FormEvent, useEffect, useState } from "react";

// The Clarity Loop token app. Bank e-token rules, one device only:
// it starts locked, Paul unlocks it once with his name and developer
// code, and the server hands over the two token secrets (his developer
// token and Carine Sanadina's complimentary token) exactly once, to
// that authorization only. The secrets live in this browser's local
// storage and nowhere else on the device; every code after that is
// computed here, offline, with no network call. If the storage is
// wiped, setup simply repeats. Removing the token below forgets the
// secrets on this device.

const STORAGE_KEY = "clarity-loop-token-secrets-v1";

interface TokenSecrets {
  developer: string | null;
  complimentary: string | null;
}

interface PanelState {
  key: keyof TokenSecrets;
  label: string;
  tierLine: string;
  code: string;
}

function readStoredSecrets(): TokenSecrets | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TokenSecrets>;
    if (typeof parsed.developer !== "string" || !parsed.developer) return null;
    return {
      developer: parsed.developer,
      complimentary: typeof parsed.complimentary === "string" && parsed.complimentary ? parsed.complimentary : null,
    };
  } catch {
    return null;
  }
}

export function TokenApp() {
  const [phase, setPhase] = useState<"loading" | "setup" | "ready">("loading");
  const [secrets, setSecrets] = useState<TokenSecrets | null>(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [panels, setPanels] = useState<PanelState[]>([]);
  const [secondsLeft, setSecondsLeft] = useState(30);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    const stored = readStoredSecrets();
    if (stored) {
      setSecrets(stored);
      setPhase("ready");
    } else {
      setPhase("setup");
    }
  }, []);

  useEffect(() => {
    if (phase !== "ready" || !secrets) return;
    let cancelled = false;
    const tick = async () => {
      const now = new Date();
      setSecondsLeft(totpSecondsRemaining(now));
      const entries: { key: keyof TokenSecrets; label: string; tierLine: string; secret: string }[] = [
        { key: "developer", label: "Paul", tierLine: "Developer", secret: secrets.developer ?? "" },
        { key: "complimentary", label: "Carine", tierLine: "Complimentary", secret: secrets.complimentary ?? "" },
      ];
      const next: PanelState[] = [];
      for (const entry of entries) {
        if (!entry.secret) continue;
        const value = await tokenCodeOnDevice(entry.secret, now);
        next.push({ key: entry.key, label: entry.label, tierLine: entry.tierLine, code: value });
      }
      if (!cancelled) setPanels(next);
    };
    void tick();
    const timer = window.setInterval(() => { void tick(); }, 500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [phase, secrets]);

  const submitSetup = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const response = await fetch("/api/dev-token/secret", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: name.trim(), code }),
      });
      const data = (await response.json().catch(() => ({}))) as { developer?: string | null; complimentary?: string | null; error?: string };
      if (response.ok && data.developer) {
        const next: TokenSecrets = { developer: data.developer, complimentary: data.complimentary ?? null };
        try {
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
          setError("This browser would not store the token. Free some space and try again.");
          return;
        }
        setSecrets(next);
        setPhase("ready");
        return;
      }
      setError(data.error || "That name and code do not match our records. Check both and try again.");
    } catch {
      setError("The token could not be set up. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  };

  // The token speaks the studio's own language: its code IS a
  // CL-XXXX-XXXX code, presented whole and copied whole, so what
  // Paul pastes into the sign-in box is exactly what he sees.
  // (Paul, 2026-12-31: "I need it to be alphanumerical directly
  // from the token.")
  const copyCode = async (panel: PanelState) => {
    try {
      await navigator.clipboard.writeText(formatTokenCode(panel.code));
      setCopiedKey(panel.key);
      window.setTimeout(() => setCopiedKey((current) => (current === panel.key ? null : current)), 2000);
    } catch {
      // Clipboard can refuse in some browsers; the code stays on screen to read.
    }
  };

  const removeToken = () => {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Nothing to forget if storage itself is unavailable.
    }
    setSecrets(null);
    setPanels([]);
    setPhase("setup");
  };

  return (
    <main className="token-shell">
      <div className="token-card">
        <p className="token-brand">CLARITY LOOP</p>
        <h1 className="token-title">Token</h1>

        {phase === "loading" && <p className="token-note">Opening your token…</p>}

        {phase === "setup" && (
          <>
            <p className="token-note">One-time setup. Your name and your developer code unlock the token on this device. After this, the token works on its own, even offline.</p>
            <form onSubmit={submitSetup} className="token-form">
              <label><span>Name</span><input autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Your name" /></label>
              <label><span>Your developer code</span><input autoComplete="off" autoCapitalize="characters" spellCheck={false} value={code} onChange={(event) => setCode(formatCodeInput(event.target.value))} placeholder="CL-XXXX-XXXX" /></label>
              {error && <p className="token-error" role="alert">{error}</p>}
              <button className="token-submit" type="submit" disabled={submitting}>{submitting ? "Unlocking…" : "Unlock the token"}</button>
            </form>
          </>
        )}

        {phase === "ready" && (
          <>
            <div className="token-panels">
              {panels.map((panel) => (
                <div key={panel.key} className="token-panel">
                  <span className="token-panel-label">{panel.label} — {panel.tierLine}</span>
                  <button type="button" className="token-code" onClick={() => { void copyCode(panel); }} aria-label={`Copy the ${panel.tierLine} code`}>
                    {panel.code ? formatTokenCode(panel.code) : "······"}
                  </button>
                  <button type="button" className="token-copy-button" onClick={() => { void copyCode(panel); }}>
                    {copiedKey === panel.key ? "Copied" : "Copy"}
                  </button>
                  <p className="token-panel-help">Type your name and this code in the Clarity Loop sign-in box.</p>
                </div>
              ))}
            </div>
            <div className="token-countdown" aria-hidden="true"><div className="token-countdown-fill" style={{ width: `${(secondsLeft / 30) * 100}%` }} /></div>
            <p className="token-note">New codes in {secondsLeft} seconds. A code signs in on Clarity Loop and opens every paid feature for its tier.</p>
            <button type="button" className="token-remove" onClick={removeToken}>Remove the token from this device</button>
          </>
        )}

        <p className="token-credit">by ETL GIS Consulting LLC</p>
      </div>
    </main>
  );
}
