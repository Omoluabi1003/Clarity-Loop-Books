import { AlertTriangle, Check, Download, Headphones, LoaderCircle, Unlock } from "@/lib/icons";
import { useEffect, useMemo, useState } from "react";
import { AUDIOBOOK_VOICES, DEFAULT_AUDIOBOOK_VOICE_ID, audiobookFilename } from "@/lib/audiobook-voices";
import { analyzeBookOriginality } from "@/lib/originality";
import { countWords } from "@/lib/book-budget";
import type { Book } from "@/lib/types";

interface ChapterAudio {
  url: string;
  filename: string;
  voiceLabel: string;
}

interface AudiobookUnlock {
  holder: string;
  tier: "developer" | "standard";
  boundBookId: string | null;
  boundBookTitle: string | null;
}

const AUDIOBOOK_BUY_URL = "https://buy.stripe.com/9B66oJ1lf2z69T92dh3gk04";

export function AudiobookStudio({ book }: { book: Book }) {
  const [voiceId, setVoiceId] = useState(DEFAULT_AUDIOBOOK_VOICE_ID);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState<Record<string, ChapterAudio>>({});
  const [code, setCode] = useState("");
  const [checkingCode, setCheckingCode] = useState(false);
  const [codeError, setCodeError] = useState("");
  const [unlock, setUnlock] = useState<AudiobookUnlock | null>(null);
  const originality = useMemo(() => analyzeBookOriginality(book), [book]);
  const flagged = useMemo(() => new Set(originality.flaggedChapterNumbers), [originality]);
  const voice = AUDIOBOOK_VOICES.find((item) => item.id === voiceId) ?? AUDIOBOOK_VOICES[0];
  const chapters = book.chapters.filter((chapter) => chapter.content.trim().length > 0);

  // The unlock lives in a signed httpOnly cookie set by the server, the
  // same way the author code sign-in is remembered. The code itself is
  // never stored on the device; this only asks the server who is
  // unlocked when the studio opens.
  useEffect(() => {
    let live = true;
    void fetch("/api/audiobook/verify", { credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : { unlock: null }))
      .then((data: { unlock: AudiobookUnlock | null }) => { if (live) setUnlock(data.unlock); })
      .catch(() => { /* Locked is the honest default when the check cannot run. */ });
    return () => { live = false; };
  }, []);

  const boundElsewhere = Boolean(unlock && unlock.tier === "standard" && unlock.boundBookId && unlock.boundBookId !== book.id);
  const unlockedForThisBook = Boolean(unlock && !boundElsewhere);

  const submitCode = async () => {
    const entered = code.trim();
    if (!entered || checkingCode) return;
    setCheckingCode(true);
    setCodeError("");
    try {
      const response = await fetch("/api/audiobook/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ code: entered }),
      });
      const detail = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(detail.error || "That audiobook code does not match our records. Check the code and try again.");
      setUnlock({
        holder: detail.holder,
        tier: detail.tier,
        boundBookId: detail.boundBookId ?? null,
        boundBookTitle: detail.boundBookTitle ?? null,
      });
      setCode("");
    } catch (reason) {
      setUnlock(null);
      setCodeError(reason instanceof Error ? reason.message : "That audiobook code does not match our records. Check the code and try again.");
    } finally {
      setCheckingCode(false);
    }
  };

  const generate = async (chapterId: string) => {
    const chapter = book.chapters.find((item) => item.id === chapterId);
    if (!chapter || workingId) return;
    setWorkingId(chapterId);
    setError("");
    try {
      const response = await fetch("/api/audiobook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ book, chapter, voice: voiceId }),
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        if (response.status === 401 || response.status === 403) setUnlock(null);
        throw new Error(detail.error || "Narration failed.");
      }
      const blob = await response.blob();
      const disposition = response.headers.get("Content-Disposition") || "";
      const filename = disposition.match(/filename="([^"]+)"/)?.[1] || audiobookFilename(book.title, chapter.chapterNumber, chapter.title);
      const previous = done[chapterId];
      if (previous) URL.revokeObjectURL(previous.url);
      setDone((current) => ({
        ...current,
        [chapterId]: { url: URL.createObjectURL(blob), filename, voiceLabel: response.headers.get("X-Audiobook-Voice") || voice.label },
      }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Narration failed. Your book remains saved.");
    } finally {
      setWorkingId(null);
    }
  };

  return (
    <section className="audiobook-studio" aria-label="Audiobook studio">
      <div className="audiobook-heading">
        <span className="audiobook-icon"><Headphones size={22} /></span>
        <div>
          <h3>Audiobook Studio</h3>
          <p>Turn a finished chapter into a narrated audio file, one chapter at a time. Audiobooks are a separate per-book cost: $299 per book, up to 100,000 words, in one chosen voice.</p>
        </div>
      </div>

      {unlockedForThisBook && unlock?.tier === "developer" && (
        <p className="audiobook-unlock active" role="status">
          <Check size={15} /> Your developer code is active, {unlock.holder}. Audiobooks are free for you, forever, on every book. No payment is needed.
        </p>
      )}
      {unlockedForThisBook && unlock?.tier === "standard" && (
        <p className="audiobook-unlock active" role="status">
          <Check size={15} /> Your audiobook code is active for this book, {unlock.holder}. It unlocks narration for this one book, in one chosen voice.
        </p>
      )}
      {boundElsewhere && unlock && (
        <p className="audiobook-unlock" role="status">
          <AlertTriangle size={15} /> Your audiobook code covers {unlock.boundBookTitle ? `"${unlock.boundBookTitle}"` : "a different book"}, so it does not unlock this book. Each standard audiobook code covers one book.
        </p>
      )}

      {!unlockedForThisBook && (
        <>
          <div className="audiobook-buy-row">
            <strong>$299 per book, up to 100,000 words</strong>
            <a className="audiobook-buy" href={AUDIOBOOK_BUY_URL} target="_blank" rel="noreferrer">Buy the audiobook for this book</a>
          </div>

          <div className="audiobook-code">
            <label htmlFor="audiobook-code-input">Have an audiobook code?</label>
            <p>When you buy the audiobook, you get a code. Enter it here and this device remembers it, so you only enter it once. One standard code unlocks narration for one book.</p>
            <div className="audiobook-code-row">
              <input
                id="audiobook-code-input"
                type="text"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter") void submitCode(); }}
                placeholder="AB-XXXX-XXXX"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                disabled={checkingCode}
              />
              <button type="button" className="audiobook-unlock-button" onClick={() => void submitCode()} disabled={checkingCode || !code.trim()}>
                {checkingCode ? <LoaderCircle className="spin" size={15} /> : <Unlock size={15} />}
                Unlock narration
              </button>
            </div>
            {codeError && <p className="export-error" role="alert"><AlertTriangle size={16} /> {codeError}</p>}
          </div>
        </>
      )}

      <label className="audiobook-voice">
        <span>Choose a voice</span>
        <select value={voiceId} onChange={(event) => setVoiceId(event.target.value)} disabled={Boolean(workingId)}>
          {AUDIOBOOK_VOICES.map((item) => (
            <option key={item.id} value={item.id}>{item.label}</option>
          ))}
        </select>
        <small>{voice.description}</small>
      </label>

      {error && <p className="export-error" role="alert"><AlertTriangle size={16} /> {error}</p>}

      <div className="audiobook-chapters">
        {chapters.length === 0 && <p className="audiobook-empty">No chapter has words yet. Write a chapter first, then come back here to narrate it.</p>}
        {chapters.map((chapter) => {
          const isFlagged = flagged.has(chapter.chapterNumber);
          const audio = done[chapter.id];
          const working = workingId === chapter.id;
          return (
            <div className="audiobook-row" key={chapter.id}>
              <div className="audiobook-row-main">
                <strong>Chapter {chapter.chapterNumber}: {chapter.title}</strong>
                <small>{countWords(chapter.content).toLocaleString()} words</small>
                {isFlagged && <span className="readiness-warning"><AlertTriangle size={14} /> The originality report flags this chapter, so it cannot be narrated yet. Fix the flagged passages in the chapter first.</span>}
                {!unlockedForThisBook && !isFlagged && <span className="audiobook-progress">Narration is locked for this book. Buy the audiobook or enter your audiobook code above to unlock it.</span>}
                {working && <span className="audiobook-progress"><LoaderCircle className="spin" size={14} /> Narrating this chapter with the {voice.label} voice. A long chapter can take a few minutes.</span>}
                {audio && !working && <span className="audiobook-ready"><Check size={14} /> Ready, narrated by the {audio.voiceLabel} voice.</span>}
              </div>
              {audio && (
                <div className="audiobook-player">
                  <audio controls src={audio.url} />
                  <a href={audio.url} download={audio.filename}><Download size={14} /> Download this chapter</a>
                </div>
              )}
              <button type="button" className="audiobook-generate" disabled={isFlagged || Boolean(workingId) || !unlockedForThisBook} onClick={() => generate(chapter.id)}>
                {working ? <LoaderCircle className="spin" size={15} /> : <Headphones size={15} />}
                {audio ? "Narrate again" : "Make audio"}
              </button>
            </div>
          );
        })}
      </div>

      <p className="audiobook-note">
        You get one WAV audio file for each chapter. The narration is read by an AI voice, so say that wherever the
        audiobook is sold or shared. Audible and ACX do not accept AI narration unless they authorise it. Sell these
        files direct to your readers, and on stores that accept declared AI narration.
      </p>
    </section>
  );
}
