"use client";

import { Bug, MessageSquarePlus, Send, X } from "@/lib/icons";
import { useState } from "react";
import type { BetaFeedback, Book, FeedbackSeverity, FeedbackType } from "@/lib/types";

export function BetaFeedbackPanel({ books, onSubmit }: { books: Book[]; onSubmit: (feedback: BetaFeedback) => void }) {
  const [open, setOpen] = useState(false);
  const [bookId, setBookId] = useState(books[0]?.id || "");
  const [type, setType] = useState<FeedbackType>("bug");
  const [severity, setSeverity] = useState<FeedbackSeverity>("medium");
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "device-only">("idle");
  const submit = async () => {
    if (!bookId || message.trim().length < 10 || status === "sending") return;
    const entry: BetaFeedback = { id: `feedback-${Date.now()}`, bookId, type, severity, message: message.trim(), createdAt: new Date().toISOString() };
    // The note is always saved with the project on this device first.
    onSubmit(entry);
    setStatus("sending");
    try {
      const book = books.find((item) => item.id === bookId);
      const response = await fetch("/api/feedback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type, severity, message: entry.message, bookTitle: book?.title || "" }) });
      const data = (await response.json().catch(() => ({}))) as { delivered?: boolean };
      // Only a delivered true from the server may be shown as sent.
      setStatus(response.ok && data.delivered ? "sent" : "device-only");
    } catch {
      setStatus("device-only");
    }
    setMessage("");
    window.setTimeout(() => setStatus("idle"), 6000);
  };
  if (!open) return <button className="feedback-launcher" onClick={() => setOpen(true)}><MessageSquarePlus size={17} /> Beta feedback</button>;
  return <aside className="feedback-panel" aria-label="Beta feedback" tabIndex={-1}><div><strong><Bug size={17} /> Report beta feedback</strong><button aria-label="Close feedback" onClick={() => setOpen(false)}><X size={17} /></button></div><label>Book<select value={bookId} onChange={(event) => setBookId(event.target.value)}>{books.map((book) => <option value={book.id} key={book.id}>{book.title}</option>)}</select></label><label>Type<select value={type} onChange={(event) => setType(event.target.value as FeedbackType)}><option value="bug">Report a Bug</option><option value="export_issue">Report Export Issue</option><option value="content_quality">Content Quality</option><option value="feature_request">Suggest Improvement</option><option value="general">General</option></select></label><label>Severity<select value={severity} onChange={(event) => setSeverity(event.target.value as FeedbackSeverity)}><option>low</option><option>medium</option><option>high</option><option>critical</option></select></label><label>What happened?<textarea value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Include the chapter, action, expected result, and what happened." /></label><button className="primary-button" disabled={!bookId || message.trim().length < 10 || status === "sending"} onClick={() => void submit()}><Send size={15} /> {status === "sending" ? "Sending..." : status === "sent" ? "Feedback sent" : status === "device-only" ? "Saved on this device" : "Submit feedback"}</button><small>{status === "sent" ? "Your note reached the beta team." : status === "device-only" ? "Saved on this device only. Sending is not set up yet, so the beta team cannot see this note." : "Your note is saved with the project on this device. It reaches the beta team only when sending is set up."}</small></aside>;
}
