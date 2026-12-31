import { AlertTriangle, Check, Languages, LoaderCircle, Unlock } from "@/lib/icons";
import { useEffect, useMemo, useState } from "react";
import { bookForTranslationRequest, countBookWords, buildTranslatedBookCopy, storedTranslationIsCurrent, translationSourceHash, TRANSLATION_WORD_LIMIT, type StoredChapterTranslation } from "@/lib/book-content-translation";
import { BOOK_LANGUAGES, bookLanguagePromptName, normalizeBookLanguage } from "@/lib/book-language";
import type { Book } from "@/lib/types";

interface TranslationUnlock {
  holder: string;
  tier: "developer" | "standard";
  boundBookId: string | null;
  boundBookTitle: string | null;
  boundLanguage: string | null;
  boundLanguageName: string | null;
}

interface TranslatedMeta {
  title: string;
  subtitle: string;
  authorBio: string;
  closingNotes: string;
}

interface StoredProgress {
  meta: TranslatedMeta | null;
  chapters: Record<string, StoredChapterTranslation>;
}

const TRANSLATION_BUY_URL = "https://buy.stripe.com/5kQ3cx9RLc9G8P5g473gk03";
const EMPTY_PROGRESS: StoredProgress = { meta: null, chapters: {} };

function progressKey(bookId: string, language: string): string {
  return `clarity-loop-translation-progress:${bookId}:${language}`;
}

function loadProgress(bookId: string, language: string): StoredProgress {
  try {
    const raw = window.localStorage.getItem(progressKey(bookId, language));
    if (!raw) return EMPTY_PROGRESS;
    const parsed = JSON.parse(raw) as StoredProgress;
    return { meta: parsed.meta ?? null, chapters: parsed.chapters ?? {} };
  } catch {
    return EMPTY_PROGRESS;
  }
}

function saveProgress(bookId: string, language: string, progress: StoredProgress): void {
  try {
    window.localStorage.setItem(progressKey(bookId, language), JSON.stringify(progress));
  } catch {
    // A full or blocked store only loses the resume shortcut, never the book.
  }
}

function clearProgress(bookId: string, language: string): void {
  try {
    window.localStorage.removeItem(progressKey(bookId, language));
  } catch {
    // Nothing to clear is fine.
  }
}

export function TranslationStudio({ book, onAddBook }: { book: Book; onAddBook?: (book: Book) => void }) {
  const bookLanguage = normalizeBookLanguage(book.language);
  const languageOptions = useMemo(() => BOOK_LANGUAGES.filter((language) => language.code !== bookLanguage), [bookLanguage]);
  const [pickedLanguage, setPickedLanguage] = useState<string>(languageOptions[0]?.code ?? "fr");
  const [code, setCode] = useState("");
  const [checkingCode, setCheckingCode] = useState(false);
  const [codeError, setCodeError] = useState("");
  const [unlock, setUnlock] = useState<TranslationUnlock | null>(null);
  const [phase, setPhase] = useState<"idle" | "working" | "failed" | "done">("idle");
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [failedChapter, setFailedChapter] = useState<{ number: number; title: string } | null>(null);
  const [error, setError] = useState("");
  const [createdTitle, setCreatedTitle] = useState("");
  const [redoneNote, setRedoneNote] = useState("");
  const totalWords = useMemo(() => countBookWords(book), [book]);
  const overLimit = totalWords > TRANSLATION_WORD_LIMIT;
  const totalChapters = book.chapters.length;

  // A standard code bound to one language always translates into that
  // language; the picker follows the binding.
  const targetLanguage = unlock?.tier === "standard" && unlock.boundLanguage ? unlock.boundLanguage : pickedLanguage;

  // Resume state: finished chapters are kept on this device, per book
  // and language, so a closed studio or a failed chapter never loses
  // the chapters already translated. The stored progress is reloaded
  // during render whenever the book or the language changes.
  const activeKey = `${book.id}:${targetLanguage}`;
  const [progressState, setProgressState] = useState<{ key: string; progress: StoredProgress }>({ key: "", progress: EMPTY_PROGRESS });
  if (progressState.key !== activeKey) {
    setProgressState({ key: activeKey, progress: loadProgress(book.id, targetLanguage) });
    setPhase("idle");
    setFailedChapter(null);
    setError("");
    setCreatedTitle("");
    setRedoneNote("");
  }
  const progress = progressState.progress;
  const doneChapters = progress.chapters;
  // A kept translation only counts as done when it was made from the
  // chapter exactly as it stands now. A chapter the author edited
  // after translating is stale: it is translated again on resume, and
  // the author is told, instead of the old words quietly shipping.
  const staleChapters = book.chapters.filter(
    (chapter) => doneChapters[chapter.id] && !storedTranslationIsCurrent(doneChapters[chapter.id], chapter),
  );
  const staleIds = new Set(staleChapters.map((chapter) => chapter.id));
  const doneCount = book.chapters.filter((chapter) => storedTranslationIsCurrent(doneChapters[chapter.id], chapter)).length;

  // The unlock lives in a signed httpOnly cookie set by the server, the
  // same way the audiobook unlock is remembered. The code itself is
  // never stored on the device; this only asks the server who is
  // unlocked when the studio opens.
  useEffect(() => {
    let live = true;
    void fetch("/api/translation/verify", { credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : { unlock: null }))
      .then((data: { unlock: TranslationUnlock | null }) => { if (live) setUnlock(data.unlock); })
      .catch(() => { /* Locked is the honest default when the check cannot run. */ });
    return () => { live = false; };
  }, []);

  const boundBookElsewhere = Boolean(unlock && unlock.tier === "standard" && unlock.boundBookId && unlock.boundBookId !== book.id);
  const unlockedForThisBook = Boolean(unlock && !boundBookElsewhere);
  const languageName = bookLanguagePromptName(targetLanguage);
  const currentChapter = book.chapters.find((chapter) => chapter.id === currentId) ?? null;

  const submitCode = async () => {
    const entered = code.trim();
    if (!entered || checkingCode) return;
    // Switching codes: a code already active on this device stays
    // active when the new entry fails, so a mistyped second code can
    // never lock the author out of the code that already works.
    const hadUnlock = unlock;
    setCheckingCode(true);
    setCodeError("");
    try {
      const response = await fetch("/api/translation/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ code: entered }),
      });
      const detail = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(detail.error || "That translation code does not match our records. Check the code and try again.");
      setUnlock({
        holder: detail.holder,
        tier: detail.tier,
        boundBookId: detail.boundBookId ?? null,
        boundBookTitle: detail.boundBookTitle ?? null,
        boundLanguage: detail.boundLanguage ?? null,
        boundLanguageName: detail.boundLanguageName ?? null,
      });
      setCode("");
    } catch (reason) {
      if (!hadUnlock) setUnlock(null);
      setCodeError(reason instanceof Error ? reason.message : "That translation code does not match our records. Check the code and try again.");
    } finally {
      setCheckingCode(false);
    }
  };

  const failRun = (message: string, chapter?: { number: number; title: string }) => {
    if (chapter) setFailedChapter(chapter);
    setError(message);
    setPhase("failed");
    setCurrentId(null);
  };

  const run = async () => {
    if (phase === "working" || overLimit || !unlockedForThisBook) return;
    setPhase("working");
    setError("");
    setFailedChapter(null);
    const working: StoredProgress = { meta: progress.meta, chapters: { ...progress.chapters } };
    const redone: { number: number; title: string }[] = [];
    const noteRedone = () => {
      if (redone.length === 0) return;
      const list = redone.map((chapter) => `Chapter ${chapter.number}: ${chapter.title}`).join("; ");
      setRedoneNote(`${list} ${redone.length === 1 ? "was" : "were"} changed after being translated, so the old translation was set aside and the chapter was translated again from your new words.`);
    };
    const publish = () => {
      const snapshot: StoredProgress = { meta: working.meta, chapters: { ...working.chapters } };
      setProgressState({ key: activeKey, progress: snapshot });
      saveProgress(book.id, targetLanguage, snapshot);
    };
    try {
      if (!working.meta) {
        const response = await fetch("/api/translation/meta", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            book: { id: book.id, title: book.title, subtitle: book.subtitle, authorBio: book.authorBio, closingNotes: book.closingNotes ?? "", language: book.language },
            targetLanguage,
          }),
        });
        const detail = await response.json().catch(() => ({}));
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) setUnlock(null);
          failRun(detail.error || "The book details could not be translated. Your book is untouched.");
          return;
        }
        working.meta = { title: detail.title, subtitle: detail.subtitle ?? "", authorBio: detail.authorBio ?? "", closingNotes: detail.closingNotes ?? "" };
        publish();
      }
      // Chapter requests carry the book without its cover artwork:
      // an uploaded cover can run past a megabyte and a half and bust
      // the server request size limit, which used to fail every
      // chapter while the small book-details request still worked.
      const requestBook = bookForTranslationRequest(book);
      for (const chapter of book.chapters) {
        const kept = working.chapters[chapter.id];
        if (kept && storedTranslationIsCurrent(kept, chapter)) continue;
        const wasStale = Boolean(kept);
        setCurrentId(chapter.id);
        const response = await fetch("/api/translation/chapter", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ book: requestBook, chapter, targetLanguage }),
        });
        const detail = await response.json().catch(() => ({}));
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) setUnlock(null);
          failRun(detail.error || "This chapter could not be translated. Chapters already finished are kept.", { number: chapter.chapterNumber, title: chapter.title });
          return;
        }
        working.chapters[chapter.id] = {
          title: detail.chapter.title,
          summary: detail.chapter.summary ?? "",
          content: detail.chapter.content ?? "",
          sourceHash: translationSourceHash(chapter),
        };
        if (wasStale) {
          redone.push({ number: chapter.chapterNumber, title: chapter.title });
          noteRedone();
        }
        publish();
      }
      const copy = buildTranslatedBookCopy(book, targetLanguage, {
        title: working.meta?.title,
        subtitle: working.meta?.subtitle,
        authorBio: working.meta?.authorBio,
        closingNotes: working.meta?.closingNotes,
        chapters: working.chapters,
      }, `book-${Date.now()}`);
      onAddBook?.(copy);
      clearProgress(book.id, targetLanguage);
      setProgressState({ key: activeKey, progress: EMPTY_PROGRESS });
      setCreatedTitle(copy.title);
      setPhase("done");
      setCurrentId(null);
    } catch (reason) {
      failRun(reason instanceof Error ? reason.message : "Translation stopped. Chapters already finished are kept, and your book is untouched.");
    }
  };

  return (
    <section className="translation-studio" aria-label="Translation studio">
      <div className="translation-heading">
        <span className="translation-icon"><Languages size={22} /></span>
        <div>
          <h3>Translation Studio</h3>
          <p>Translate this whole book into another language, chapter by chapter. The translation becomes a new book on your shelf. Your original book is never changed. Translation is a separate per-book cost: $99 for one book, in one language, up to 60,000 words.</p>
        </div>
      </div>

      {unlockedForThisBook && unlock?.tier === "developer" && (
        <p className="translation-unlock active" role="status">
          <Check size={15} /> Your developer code is active, {unlock.holder}. Translation is free for you, forever, for every book and every language. No payment is needed.
        </p>
      )}
      {unlockedForThisBook && unlock?.tier === "standard" && (
        <p className="translation-unlock active" role="status">
          <Check size={15} /> Your translation code is active, {unlock.holder}. It covers this book, in one language.
        </p>
      )}
      {boundBookElsewhere && unlock && (
        <p className="translation-unlock" role="status">
          <AlertTriangle size={15} /> Your translation code covers {unlock.boundBookTitle ? `"${unlock.boundBookTitle}"` : "a different book"}, so it does not unlock this book. Each standard translation code covers one book in one language.
        </p>
      )}

      {!unlock && (
        <>
          <div className="translation-buy-row">
            <strong>$99 per book, one language, up to 60,000 words</strong>
            <a className="translation-buy" href={TRANSLATION_BUY_URL} target="_blank" rel="noreferrer">Buy translation for this book</a>
          </div>

          <div className="translation-code">
            <label htmlFor="translation-code-input">Have a translation code?</label>
            <p>When you buy translation, you get a code. Enter it here and this device remembers it, so you only enter it once. One standard code translates one book into one language.</p>
            <div className="translation-code-row">
              <input
                id="translation-code-input"
                type="text"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter") void submitCode(); }}
                placeholder="TR-XXXX-XXXX"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                disabled={checkingCode}
              />
              <button type="button" className="translation-unlock-button" onClick={() => void submitCode()} disabled={checkingCode || !code.trim()}>
                {checkingCode ? <LoaderCircle className="spin" size={15} /> : <Unlock size={15} />}
                Unlock translation
              </button>
            </div>
            {codeError && <p className="export-error" role="alert"><AlertTriangle size={16} /> {codeError}</p>}
          </div>
        </>
      )}

      {unlock && (
        <div className="translation-code">
          <label htmlFor="translation-code-switch-input">Have a different translation code?</label>
          <p>The code named above is the one active on this device, and it stays bound to the book and language it was bought for. If you bought translation for another book, or for another language, enter that code here and this device switches to it. A code that does not match changes nothing: the active code stays in place.</p>
          <div className="translation-code-row">
            <input
              id="translation-code-switch-input"
              type="text"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") void submitCode(); }}
              placeholder="TR-XXXX-XXXX"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              disabled={checkingCode}
            />
            <button type="button" className="translation-unlock-button" onClick={() => void submitCode()} disabled={checkingCode || !code.trim()}>
              {checkingCode ? <LoaderCircle className="spin" size={15} /> : <Unlock size={15} />}
              Switch to this code
            </button>
          </div>
          {codeError && <p className="export-error" role="alert"><AlertTriangle size={16} /> {codeError}</p>}
        </div>
      )}

      <label className="translation-language">
        <span>Translate into</span>
        <select value={targetLanguage} onChange={(event) => setPickedLanguage(event.target.value)} disabled={phase === "working" || Boolean(unlock?.tier === "standard" && unlock.boundLanguage)}>
          {languageOptions.map((language) => (
            <option key={language.code} value={language.code}>{language.label}</option>
          ))}
        </select>
        <small>This book has {totalWords.toLocaleString()} words. Translation covers up to {TRANSLATION_WORD_LIMIT.toLocaleString()} words per book.</small>
      </label>

      {overLimit && (
        <p className="export-error" role="alert"><AlertTriangle size={16} /> This book is over the 60,000 word translation limit, so it cannot be translated as one book. Your book is untouched. Split the book, or write to ETL GIS Consulting about a longer book.</p>
      )}
      {error && <p className="export-error" role="alert"><AlertTriangle size={16} /> {error}</p>}
      {failedChapter && phase === "failed" && (
        <p className="translation-progress-note">Stopped at chapter {failedChapter.number}: {failedChapter.title}. The {doneCount} finished {doneCount === 1 ? "chapter is" : "chapters are"} kept. Press Resume and the translation carries on from this chapter.</p>
      )}
      {phase === "working" && currentChapter && (
        <p className="translation-progress-note"><LoaderCircle className="spin" size={14} /> Translating chapter {currentChapter.chapterNumber} of {totalChapters}: {currentChapter.title}. A long chapter can take a minute or two.</p>
      )}
      {phase !== "working" && phase !== "done" && doneCount > 0 && (
        <p className="translation-progress-note">{doneCount} of {totalChapters} chapters are already translated into {languageName} and kept on this device.</p>
      )}
      {staleChapters.length > 0 && phase !== "done" && (
        <p className="translation-progress-note">
          {staleChapters.map((chapter) => `Chapter ${chapter.chapterNumber}: ${chapter.title}`).join("; ")} {staleChapters.length === 1 ? "was" : "were"} changed after being translated. The old translation will not be used. Press {phase === "failed" ? "Resume" : "Continue"} and {staleChapters.length === 1 ? "it is" : "they are"} translated again from your new words.
        </p>
      )}
      {redoneNote && (
        <p className="translation-progress-note">{redoneNote}</p>
      )}
      {phase === "done" && (
        <p className="translation-unlock active" role="status">
          <Check size={15} /> Done. {createdTitle ? `"${createdTitle}"` : "Your translated book"} is on your shelf, next to the original. The original book was not changed.
        </p>
      )}

      <div className="translation-actions">
        <button type="button" className="translation-start" onClick={() => void run()} disabled={!unlockedForThisBook || overLimit || phase === "working" || totalChapters === 0}>
          {phase === "working" ? <LoaderCircle className="spin" size={15} /> : <Languages size={15} />}
          {phase === "working" ? "Translating" : phase === "failed" ? "Resume translation" : doneCount > 0 ? "Continue translation" : `Translate this book into ${languageName}`}
        </button>
        {!unlockedForThisBook && !boundBookElsewhere && <span className="translation-locked-note">Translation is locked for this book. Buy translation or enter your translation code above to unlock it.</span>}
      </div>

      {totalChapters > 0 && (doneCount > 0 || phase === "working" || phase === "failed") && (
        <div className="translation-chapters">
          {book.chapters.map((chapter) => {
            const done = storedTranslationIsCurrent(doneChapters[chapter.id], chapter);
            const stale = staleIds.has(chapter.id);
            const working = currentId === chapter.id;
            const failed = phase === "failed" && failedChapter?.number === chapter.chapterNumber && !done && !stale;
            return (
              <div className="translation-row" key={chapter.id}>
                <div className="translation-row-main">
                  <strong>Chapter {chapter.chapterNumber}: {chapter.title}</strong>
                  {done && <span className="translation-ready"><Check size={14} /> Translated</span>}
                  {stale && !working && <span className="readiness-warning"><AlertTriangle size={14} /> Changed since it was translated. It will be translated again.</span>}
                  {working && <span className="translation-progress"><LoaderCircle className="spin" size={14} /> Translating now</span>}
                  {failed && <span className="readiness-warning"><AlertTriangle size={14} /> This chapter did not translate. Resume to try it again.</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <p className="translation-note">
        The translation is made by the Clarity Loop brain, an AI service. Read it through before you publish, the way
        you would read any translator&rsquo;s work. Names and numbers are kept as they are, and your original book stays
        exactly as you wrote it.
      </p>
    </section>
  );
}
