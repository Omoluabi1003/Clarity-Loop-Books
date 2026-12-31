"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { ArrowRight, BookOpenText, Check, Mail, Sparkles } from "@/lib/icons";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { BrandMark } from "@/components/BrandMark";
import { decodeBookPreview } from "@/lib/book-preview";

export default function BookPreviewPage() {
  const searchParams = useSearchParams();
  const preview = useMemo(() => decodeBookPreview(searchParams.get("book") || ""), [searchParams]);
  const [joined, setJoined] = useState(false);
  const [captured, setCaptured] = useState(false);

  useEffect(() => {
    if (!preview) return;
    const key = `clarity-preview-metrics-${preview.id}`;
    const metrics = JSON.parse(localStorage.getItem(key) || '{"views":0,"conversions":0}') as { views: number; conversions: number };
    localStorage.setItem(key, JSON.stringify({ ...metrics, views: metrics.views + 1 }));
  }, [preview]);

  const join = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!preview) return;
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") || "");
    const key = `clarity-preview-metrics-${preview.id}`;
    const metrics = JSON.parse(localStorage.getItem(key) || '{"views":1,"conversions":0}') as { views: number; conversions: number };
    localStorage.setItem(key, JSON.stringify({ ...metrics, conversions: metrics.conversions + 1, latestEmail: email }));
    setJoined(true);
    // The device copy above is only a copy. The signup is also
    // recorded on the Clarity Loop server, where the operator can
    // read it and pass it to the author (audit item M9). The success
    // wording below says which of the two actually happened.
    void fetch("/api/preview-signup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, bookId: preview.id, bookTitle: preview.title }) })
      .then(async (response) => {
        const data = (await response.json().catch(() => ({}))) as { captured?: boolean };
        setCaptured(Boolean(response.ok && data.captured));
      })
      .catch(() => setCaptured(false));
  };

  if (!preview) return <main className="public-preview invalid-preview"><BrandMark /><h1>This preview link is incomplete.</h1><p>Ask the author for a new Clarity Loop book preview link.</p></main>;

  return <main className="public-preview">
    <header><Link href="/" className="preview-brand"><BrandMark /><span><strong>Clarity Loop</strong><small>AUTHOR PREVIEW</small></span></Link><span><Sparkles size={14} /> Early reader access</span></header>
    <section className="public-preview-hero">
      <div className="public-preview-cover" style={preview.coverImageUrl ? { backgroundImage: `url(${preview.coverImageUrl})` } : undefined}><small>{preview.genre}</small><BookOpenText size={40} /><h1>{preview.title}</h1><p>{preview.subtitle}</p><strong>{preview.authorName}</strong></div>
      <div className="public-preview-copy"><p className="eyebrow">A NEW BOOK FOR {preview.audience.toUpperCase()}</p><h2>{preview.summary}</h2><p className="preview-byline">A forthcoming book by <strong>{preview.authorName}</strong></p>
        <div className="sample-card"><small>FROM THE MANUSCRIPT</small><p>{preview.sample}</p></div>
        {joined ? <div className="waitlist-success"><Check size={22} /><div><strong>Thanks for your interest.</strong><p>{captured ? "Your email has been recorded by Clarity Loop and saved on this device. The author is not emailed automatically; Clarity Loop keeps the record so it can be passed to the author." : "Your email was saved on this device only. It could not be recorded by Clarity Loop just now, so the author cannot see it yet. Please contact the author directly to join the reader list."}</p></div></div> : <form onSubmit={join}><label htmlFor="reader-email">Register your interest in this book.</label><div><Mail size={18} /><input id="reader-email" name="email" type="email" placeholder="you@example.com" required /><button type="submit">Register interest <ArrowRight size={16} /></button></div><small>Honest note: your email is saved on this device and recorded by Clarity Loop so it can be passed to the author. The author is not emailed automatically.</small></form>}
      </div>
    </section>
    {preview.attribution && <footer>Created and published with <Link href="/">Clarity Loop</Link> · The AI Author Operating System</footer>}
  </main>;
}
