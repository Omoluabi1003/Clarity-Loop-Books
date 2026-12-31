import { AlertTriangle, Archive, ArrowLeft, Headphones, ImageIcon, Languages, BookOpen, BriefcaseBusiness, Check, ChevronDown, ChevronLeft, ChevronRight, Download, Eraser, Expand, Focus, Lock, MoreVertical, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, PenLine, PenOverPage, RefreshCcw, Save, Scissors, Sparkles, Trash2, Unlock, X } from "@/lib/icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { countWords } from "@/lib/book-budget";
import { downloadBookExport } from "@/lib/export-download";
import { analyzeChapterQuality } from "@/lib/quality";
import { analyzeChapterOriginality } from "@/lib/originality";
import { AI_ACTIONS, aiCardParagraphs, aiCardPatch, aiSourceLabel, buildAiCard, buildBoardCards, buildChapterPreview, buildOutlineRows, buildPaletteActions, chapterStatusLabel, explainQualityFlag, groupChaptersByPart, qualityStatusLabel, sortedChapters, type AiActionId, type AiCard, type PaletteAction } from "@/lib/studio-v2";
import { consumeGenerationJob, getGenerationJob, progressSteps, startChapterGeneration, subscribeGenerationJobs, type GenerationJob } from "@/lib/generation-jobs";
import { buildChapterTitleContext, titleQuality } from "@/lib/chapter-title-intelligence";
import type { Book, Chapter } from "@/lib/types";
import { CommandPalette } from "./CommandPalette";
import { LanguageSelector } from "./i18n/I18nProvider";
import { ManuscriptProgress } from "./ManuscriptProgress";

interface Props {
  book: Book;
  lastSaved: string;
  /** Chapter to reopen at, remembered on this device (audit item B6). */
  initialChapterId?: string;
  /** Told whenever the author moves to another chapter, so the place
      can be remembered for the next visit. */
  onChapterChange?: (chapterId: string) => void;
  onSave: () => void;
  onBack: () => void;
  onBlueprint: () => void;
  onChange: (book: Book) => void;
  onExport: () => void;
  onOpenCover: () => void;
  onOpenAudiobook: () => void;
  onExported?: (format: "pdf" | "docx") => void;
  onAuthorSuccess: () => void;
  onDelete: () => void;
  onShowBooks?: () => void;
  onNewBook?: () => void;
  onWell?: () => void;
  onOpenTranslation: () => void;
}

type Lens = "tree" | "board" | "outline";
type PanelTab = "ai" | "preview" | "checks" | "guide";
type MobilePane = "chapters" | "write" | "panel";
type PreviewDevice = "paperback" | "phone" | "tablet";

const AI_ACTION_ICONS: Record<AiActionId, typeof Sparkles> = {
  write: PenLine,
  rewrite: PenOverPage,
  expand: Expand,
  expand_cases: BriefcaseBusiness,
  regenerate_clean: RefreshCcw,
  shorten: Scissors,
  remove_repetition: Eraser,
};

/* Live view of a chapter run, driven only by the stages the server
   reports while it works, plus an honest elapsed timer. */
function GenerationProgressView({ job }: { job: GenerationJob }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (job.status !== "running") return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [job.status]);
  const steps = progressSteps(job);
  const elapsedSeconds = Math.max(0, Math.floor((now - job.startedAt) / 1000));
  const elapsed = elapsedSeconds >= 60 ? `${Math.floor(elapsedSeconds / 60)} min ${elapsedSeconds % 60} sec` : `${elapsedSeconds} sec`;
  return <div className="studio2-progress" role="status" aria-label="Chapter writing progress">
    <header><strong>Writing your chapter</strong><span className="studio2-progress-time">{elapsed}</span></header>
    {job.resumed && <p className="studio2-progress-note">The app closed during the last run, so the writing started again on its own.</p>}
    <ol className="studio2-progress-steps">
      {steps.map((step) => <li key={step.stage} className={`step-${step.state}`}>
        <span className="studio2-progress-dot">{step.state === "done" ? <Check size={11} /> : null}</span>
        <span className="studio2-progress-label">{step.label}</span>
        <span className="studio2-progress-state">{step.state === "active" ? "Working on it" : step.state === "done" ? "Done" : step.state === "not-needed" ? "Not needed" : "Waiting"}</span>
      </li>)}
    </ol>
    <p className="studio2-progress-note">You can leave this page. The writing keeps going, and the draft will be waiting when you come back.</p>
  </div>;
}

export function ChapterStudio({ book, lastSaved, initialChapterId, onChapterChange, onSave, onBack, onBlueprint, onChange, onExport, onExported, onAuthorSuccess, onDelete, onShowBooks, onNewBook, onWell, onOpenCover, onOpenAudiobook, onOpenTranslation }: Props) {
  const [activeId, setActiveId] = useState(() => (initialChapterId && book.chapters.some((chapter) => chapter.id === initialChapterId) ? initialChapterId : book.chapters.find((chapter) => !chapter.locked)?.id ?? book.chapters[0]?.id));
  const [aiCards, setAiCards] = useState<AiCard[]>([]);
  const [aiError, setAiError] = useState("");
  const [lens, setLens] = useState<Lens>("tree");
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [panelTab, setPanelTab] = useState<PanelTab>("ai");
  const [focusMode, setFocusMode] = useState(false);
  const [mobilePane, setMobilePane] = useState<MobilePane>("write");
  const [previewDevice, setPreviewDevice] = useState<PreviewDevice>("paperback");
  const [collapsedParts, setCollapsedParts] = useState<Set<string>>(new Set());
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [exportNote, setExportNote] = useState("");
  /* Set when a suggestion is inserted into the chapter on screen, so the
     studio can offer the Next Chapter step right away instead of leaving
     the author to hunt for it. Cleared when the author moves on. */
  const [insertedChapterId, setInsertedChapterId] = useState<string | null>(null);
  const cardCounter = useRef(0);
  const moreRef = useRef<HTMLDivElement>(null);
  /* Generation jobs live in a module level store (lib/generation-jobs),
     not in this component, so a run survives the author leaving the
     studio. This subscription just re-renders the studio as jobs move. */
  const [, setJobTick] = useState(0);
  useEffect(() => subscribeGenerationJobs(() => setJobTick((tick) => tick + 1)), []);
  const consumedJobs = useRef<Set<string>>(new Set());

  const chapter = book.chapters.find((item) => item.id === activeId) ?? book.chapters[0];
  const chapters = useMemo(() => sortedChapters(book), [book]);
  const index = chapters.findIndex((item) => item.id === chapter?.id);
  const wordCount = chapter ? countWords(chapter.content) : 0;
  const manuscriptWords = useMemo(() => book.chapters.reduce((sum, item) => sum + countWords(item.content), 0), [book]);
  const partGroups = useMemo(() => groupChaptersByPart(book.chapters), [book]);
  const boardCards = useMemo(() => buildBoardCards(book.chapters), [book]);
  const outlineRows = useMemo(() => buildOutlineRows(book.chapters), [book]);
  const checks = useMemo(() => chapter ? analyzeChapterQuality({ ...chapter }, book.chapters) : null, [book, chapter]);
  const originality = useMemo(() => chapter ? analyzeChapterOriginality(chapter, book.chapters) : null, [book, chapter]);
  const preview = useMemo(() => chapter ? buildChapterPreview(book, chapter) : null, [book, chapter]);
  const paletteActions = useMemo(() => buildPaletteActions(book), [book]);
  const chapterCards = useMemo(() => aiCards.filter((card) => card.chapterId === chapter?.id), [aiCards, chapter]);
  const activeJob = chapter ? getGenerationJob(book.id, chapter.id) : undefined;
  const workingAction: AiActionId | null = activeJob?.status === "running" ? activeJob.action : null;

  const patchChapter = (patch: Partial<Chapter>) => {
    if (!chapter) return;
    onChange({ ...book, status: "drafting", chapters: book.chapters.map((item) => item.id === chapter.id ? { ...item, ...patch } : item) });
  };

  const updateContent = (content: string) => {
    if (!chapter) return;
    const analysis = analyzeChapterQuality({ ...chapter, content }, book.chapters.map((item) => item.id === chapter.id ? { ...item, content } : item));
    const words = countWords(analysis.content);
    patchChapter({ content: analysis.content, actualWordCount: words, estimatedPages: Math.ceil(words / book.wordsPerPage), qualityFlags: analysis.flags, qualityScore: analysis.score, qualityStatus: analysis.status, leakageDetected: analysis.flags.includes("prompt_leakage"), duplicateDetected: analysis.flags.some((flag) => flag.startsWith("duplicate_") || flag === "repeated_phrase"), status: words < chapter.targetWordCount * .85 ? "underdeveloped" : analysis.flags.length ? "needs_review" : "edited" });
  };

  /* Brain actions run in the generation job store, outside this
     component, so leaving the studio never cancels a run. The finished
     run comes back here as a reviewable card (see the effect below).
     The editor text only changes when the author presses Insert. */
  const generate = (action: AiActionId) => {
    if (!chapter || chapter.locked) return;
    if (getGenerationJob(book.id, chapter.id)?.status === "running") return;
    setAiError("");
    setInsertedChapterId(null);
    startChapterGeneration(book, chapter, action);
    setPanelTab("ai");
    setRightOpen(true);
    /* On phones the progress and the card float over the page (design
       frames); the writer stays on the writing pane. On wider screens
       the panel is already visible beside the page. */
    setMobilePane(window.matchMedia("(max-width: 820px)").matches ? "write" : "panel");
  };

  /* A finished run for the chapter on screen becomes a suggestion card,
     once. A failed run becomes a plain message with the draft untouched.
     Runs for other chapters stay in the store until that chapter opens.
     No dependency array on purpose: the job store updates its job
     objects in place, so identity based deps would miss the moment a
     run finishes. The store tick re-renders the studio, this runs, and
     the consumed set keeps it to once per run. */
  // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberate, see above
  useEffect(() => {
    if (!activeJob || activeJob.status === "running") return;
    if (consumedJobs.current.has(activeJob.key)) return;
    consumedJobs.current.add(activeJob.key);
    if (activeJob.status === "done" && activeJob.result) {
      const resultChapter = book.chapters.find((item) => item.id === activeJob.chapterId) ?? chapter;
      if (resultChapter) {
        cardCounter.current += 1;
        const card = buildAiCard(resultChapter, activeJob.action, activeJob.result, `ai-card-${Date.now()}-${cardCounter.current}`);
        setAiCards((current) => [card, ...current]);
        setPanelTab("ai");
        setRightOpen(true);
      }
    } else if (activeJob.status === "failed") {
      setAiError(activeJob.error || "Chapter generation failed. Your draft is unchanged.");
      setPanelTab("ai");
      setRightOpen(true);
    }
    consumeGenerationJob(book.id, activeJob.chapterId);
  });

  const insertCard = (card: AiCard) => {
    patchChapter(aiCardPatch(card));
    setAiCards((current) => current.filter((item) => item.id !== card.id));
    setMobilePane("write");
    setInsertedChapterId(card.chapterId);
  };
  const discardCard = (card: AiCard) => setAiCards((current) => current.filter((item) => item.id !== card.id));

  const openPanel = (tab: PanelTab) => { setPanelTab(tab); setRightOpen(true); setMobilePane("panel"); };
  const goToChapter = (id: string) => { setActiveId(id); onChapterChange?.(id); };
  const selectChapter = (id: string) => { goToChapter(id); setLens("tree"); setMobilePane("write"); setInsertedChapterId(null); };
  const goNextChapter = () => { if (index >= 0 && index < chapters.length - 1) selectChapter(chapters[index + 1].id); };

  const runExport = async (format: "pdf" | "docx") => {
    setExportNote("");
    try {
      await downloadBookExport(book, format);
      onExported?.(format);
      setExportNote(`${format.toUpperCase()} download started.`);
    } catch (reason) {
      setExportNote(reason instanceof Error ? reason.message : "Export failed. Your project remains saved.");
    }
  };

  const runPaletteAction = (action: PaletteAction) => {
    setPaletteOpen(false);
    if (action.kind === "chapter" && action.chapterId) selectChapter(action.chapterId);
    else if (action.kind === "ai" && action.aiAction) void generate(action.aiAction);
    else if (action.kind === "export" && action.format) void runExport(action.format);
    else if (action.kind === "focus") setFocusMode((value) => !value);
    else if (action.kind === "blueprint") onBlueprint();
    else if (action.kind === "new-book") { if (onNewBook) onNewBook(); else onBack(); }
    else if (action.kind === "navigate") {
      if (action.target === "books") { if (onShowBooks) onShowBooks(); else onBack(); }
      else if (action.target === "market") window.location.assign("/market-intelligence");
      else if (action.target === "publishing") onAuthorSuccess();
      else onBack();
    }
  };

  /* Cmd+K opens the palette from anywhere in the studio. Esc leaves
     focus mode. */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setPaletteOpen((value) => !value); }
      else if (event.key === "Escape" && focusMode) setFocusMode(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusMode]);

  /* The More menu closes on an outside tap or Esc, like a native menu. */
  useEffect(() => {
    if (!moreOpen) return;
    const onPointer = (event: PointerEvent) => { if (moreRef.current && !moreRef.current.contains(event.target as Node)) setMoreOpen(false); };
    const onEsc = (event: KeyboardEvent) => { if (event.key === "Escape") setMoreOpen(false); };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onEsc);
    return () => { document.removeEventListener("pointerdown", onPointer); document.removeEventListener("keydown", onEsc); };
  }, [moreOpen]);

  if (!chapter || !checks || !preview) return null;
  const targetWords = chapter.targetWordCount || 0;
  const chapterPercent = targetWords ? Math.min(100, Math.round((wordCount / targetWords) * 100)) : 0;
  const togglePart = (partTitle: string | null) => {
    const key = partTitle || "__book";
    setCollapsedParts((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  };

  return <div className={`studio2${focusMode ? " studio2-focus" : ""}`}>
    <header className="studio2-topbar">
      <button className="studio2-back" onClick={onBack} aria-label="Back to workspace"><ArrowLeft size={15} /><span>Workspace</span></button>
      <div className="studio2-book-title"><span>Chapter Studio</span><strong title={book.title}>{book.title}</strong></div>
      <div className="studio2-lens-switch" role="tablist" aria-label="Chapter views">
        <button role="tab" aria-selected={lens === "tree"} className={lens === "tree" ? "active" : ""} onClick={() => setLens("tree")}>Write</button>
        <button role="tab" aria-selected={lens === "board"} className={lens === "board" ? "active" : ""} onClick={() => setLens("board")}>Board</button>
        <button role="tab" aria-selected={lens === "outline"} className={lens === "outline" ? "active" : ""} onClick={() => setLens("outline")}>Outline</button>
      </div>
      <div className="studio2-top-actions">
        <button className="studio2-commands" onClick={() => setPaletteOpen(true)} title="Open the command palette (Ctrl+K)"><Sparkles size={15} /><span>Commands</span><kbd>Ctrl K</kbd></button>
        <div className="studio2-more" ref={moreRef}>
          <button aria-haspopup="menu" aria-expanded={moreOpen} onClick={() => setMoreOpen((value) => !value)} title="More studio options"><MoreVertical size={15} /><span>More</span></button>
          {moreOpen && <div className="studio2-menu" role="menu" aria-label="More studio options">
            <button role="menuitem" className={focusMode ? "active" : ""} onClick={() => { setFocusMode((value) => !value); setMoreOpen(false); }}><Focus size={15} /><span>Focus</span>{focusMode && <Check size={14} />}</button>
            <button role="menuitem" onClick={() => { setMoreOpen(false); onBlueprint(); }}><BookOpen size={15} /><span>Blueprint</span></button>
            {onWell && <button role="menuitem" onClick={() => { setMoreOpen(false); onWell(); }}><Archive size={15} /><span>Author&rsquo;s Well</span></button>}
            <div className="studio2-menu-language"><LanguageSelector inline id="studio-language" /></div>
          </div>}
        </div>
        <button className="studio2-door" onClick={onOpenCover}><ImageIcon size={15} /> Cover Studio</button>
        <button className="studio2-door" onClick={onOpenAudiobook}><Headphones size={15} /> Audiobook Studio</button>
        <button className="studio2-door" onClick={onOpenTranslation}><Languages size={15} /> Translation Studio</button>
        <button className="studio2-export" onClick={onExport}><Download size={15} /> Export Book</button>
      </div>
    </header>

    <nav className="studio2-chips" aria-label="Chapters">
      {chapters.map((item) => (
        <button key={item.id} className={item.id === chapter.id ? "on" : ""} onClick={() => selectChapter(item.id)}>
          {item.chapterNumber} · {item.selectedTitle || item.title}
        </button>
      ))}
    </nav>

    <nav className="studio2-mobile-panes" aria-label="Studio panes">
      <button className={mobilePane === "chapters" ? "active" : ""} onClick={() => setMobilePane("chapters")}>Chapters</button>
      <button className={mobilePane === "write" ? "active" : ""} onClick={() => setMobilePane("write")}>Write</button>
      <button className={mobilePane === "panel" ? "active" : ""} onClick={() => setMobilePane("panel")}>Panel{chapterCards.length ? ` (${chapterCards.length})` : ""}</button>
    </nav>

    <div className={`studio2-layout${leftOpen ? "" : " left-closed"}${rightOpen ? "" : " right-closed"}`} data-mobile-pane={mobilePane}>
      <aside className="studio2-tree" aria-label="Chapters">
        <div className="studio2-pane-head">
          <span>Chapters</span>
          <button aria-label="Hide chapter list" onClick={() => setLeftOpen(false)}><PanelLeftClose size={16} /></button>
        </div>
        <div className="studio2-tree-book"><strong>{book.title}</strong><ManuscriptProgress book={book} compact /></div>
        <nav className="studio2-tree-nav">
          {partGroups.map((group) => {
            const key = group.partTitle || "__book";
            const collapsed = collapsedParts.has(key);
            return <div className="studio2-part" key={key}>
              {group.partTitle && <button className="studio2-part-head" onClick={() => togglePart(group.partTitle)} aria-expanded={!collapsed}><ChevronDown size={14} className={collapsed ? "rotated" : ""} /> {group.partTitle}</button>}
              {!collapsed && group.chapters.map((item) => {
                const words = countWords(item.content);
                return <button key={item.id} className={`studio2-tree-row${item.id === chapter.id ? " active" : ""}`} onClick={() => selectChapter(item.id)}>
                  <span className="studio2-tree-num">{item.locked ? <Lock size={11} /> : String(item.chapterNumber).padStart(2, "0")}</span>
                  <span className="studio2-tree-main"><strong>{item.selectedTitle || item.title}</strong><small>{words.toLocaleString()} words · {chapterStatusLabel(item.status)}</small></span>
                  {item.status !== "pending" && <Check size={13} className="studio2-tree-check" />}
                </button>;
              })}
            </div>;
          })}
        </nav>
        <button className="studio2-blueprint-link" onClick={onBlueprint}><Sparkles size={14} /> Blueprint</button>
      </aside>

      <main className="studio2-center">
        {!leftOpen && !focusMode && <button className="studio2-reopen left" onClick={() => setLeftOpen(true)}><PanelLeftOpen size={15} /> Chapters</button>}
        {!rightOpen && !focusMode && <button className="studio2-reopen right" onClick={() => setRightOpen(true)}><PanelRightOpen size={15} /> Panel</button>}
        {focusMode && <button className="studio2-focus-exit" onClick={() => setFocusMode(false)}><X size={14} /> Exit focus (Esc)</button>}

        {lens === "board" && <section className="studio2-board" aria-label="Chapter board">
          <div className="studio2-lens-head"><h2>Chapter board</h2><p>Select a chapter to write it.</p></div>
          <div className="studio2-board-grid">{boardCards.map((card) => <button key={card.id} className="studio2-board-card" onClick={() => selectChapter(card.id)}>
            <span className="studio2-board-top"><small>Chapter {card.chapterNumber}</small><span className={`studio2-pill-status status-${card.status}`}>{card.statusLabel}</span></span>
            <strong>{card.title}</strong>
            <p>{card.promise || "No chapter promise recorded yet."}</p>
            <span className="studio2-board-meta"><span>{card.words.toLocaleString()} / {card.targetWords.toLocaleString()} words</span>{card.qualityScore !== null && <span>Quality {card.qualityScore}</span>}{card.locked && <Lock size={12} />}</span>
          </button>)}</div>
        </section>}

        {lens === "outline" && <section className="studio2-outline" aria-label="Book outline">
          <div className="studio2-lens-head"><h2>Outline</h2><p>Select a row to write that chapter.</p></div>
          <div className="studio2-outline-table" role="table" aria-label="Chapter outline">
            <div className="studio2-outline-row head" role="row"><span>No.</span><span>Chapter</span><span>Thesis</span><span>Reader takeaway</span><span>Words</span><span>Status</span></div>
            {outlineRows.map((row) => <button key={row.id} className="studio2-outline-row" role="row" onClick={() => selectChapter(row.id)}>
              <span>{row.chapterNumber}</span><span className="outline-title">{row.title}</span><span>{row.thesis || "No thesis recorded yet."}</span><span>{row.readerTakeaway || "No takeaway recorded yet."}</span><span>{row.words.toLocaleString()} / {row.targetWords.toLocaleString()}</span><span>{row.statusLabel}</span>
            </button>)}
          </div>
        </section>}

        {lens === "tree" && <>
          <div className="studio2-editor-head">
            <div className="studio2-title-block">
              <p className="studio2-eyebrow">Chapter {String(chapter.chapterNumber).padStart(2, "0")}</p>
              <input aria-label="Chapter title" value={chapter.selectedTitle || chapter.title} disabled={chapter.locked || chapter.titleLocked}
                onChange={(event) => { const title = event.target.value; const titleContext = buildChapterTitleContext(title, book.bookDna, chapter.summary); patchChapter({ title, selectedTitle: title, titleContext, openingStyle: titleContext.suggestedOpeningStyle, chapterPromise: titleContext.chapterPromise, suggestedOpeningStyle: titleContext.suggestedOpeningStyle, emotionalDirection: titleContext.emotionalDirection, titleQuality: titleQuality(title, book.bookDna, chapter.summary) }); }} />
            </div>
            <div className="studio2-position">
              <button disabled={index <= 0} aria-label="Previous chapter" onClick={() => selectChapter(chapters[index - 1].id)}><ChevronLeft size={15} /></button>
              <span>{index + 1} / {chapters.length}</span>
              <button disabled={index >= chapters.length - 1} aria-label="Next chapter" onClick={() => selectChapter(chapters[index + 1].id)}><ChevronRight size={15} /></button>
            </div>
          </div>

          <div className="studio2-brief">
            <div><Sparkles size={15} /><span><strong>Chapter intention</strong><p>{chapter.summary}</p></span></div>
            <button onClick={() => patchChapter({ locked: !chapter.locked, status: chapter.locked ? "edited" : "locked" })}>{chapter.locked ? <Unlock size={14} /> : <Lock size={14} />}{chapter.locked ? "Unlock chapter" : "Lock chapter"}</button>
          </div>

          <div className="studio2-ai-bar">
            <div className="studio2-ai-buttons">
              <button className="studio2-ai-primary" disabled={Boolean(workingAction) || chapter.locked} onClick={() => void generate(chapter.content ? "rewrite" : "write")}><Sparkles size={15} /> {workingAction ? "Working..." : chapter.content ? "Rewrite with AI" : "Write with AI"}</button>
              <button disabled={Boolean(workingAction) || chapter.locked} onClick={() => openPanel("ai")}>More AI actions</button>
            </div>
            <button className="studio2-save" onClick={onSave}><Save size={14} /> {lastSaved}</button>
          </div>
          <p className="studio2-ai-note">Results arrive as cards in the panel. Nothing replaces your text until you press Insert.</p>
          {exportNote && <p className="studio2-export-note" role="status">{exportNote}</p>}

          <div className="studio2-paper">
            <div className="studio2-paper-meta"><span>Chapter {chapter.chapterNumber}</span><span>{wordCount.toLocaleString()} / {targetWords.toLocaleString()} words · {chapterStatusLabel(chapter.status)}</span></div>
            <div className="studio2-editor-column" data-book-content>
              <h1>{chapter.selectedTitle || chapter.title}</h1>
              {chapter.content
                ? <textarea aria-label="Chapter manuscript" value={chapter.content} disabled={chapter.locked} onChange={(event) => updateContent(event.target.value)} />
                : <div className="studio2-empty">
                    <Sparkles size={22} />
                    <h2>Your chapter is ready to begin.</h2>
                    <p>Write it yourself, or ask AI for a first draft.</p>
                    <button className="studio2-ai-primary" disabled={Boolean(workingAction) || chapter.locked} onClick={() => void generate("write")}><Sparkles size={15} /> {workingAction === "write" ? "Writing your chapter..." : "Write My Chapter"}</button>
                    <small>Target: {targetWords.toLocaleString()} words · about {chapter.estimatedPages} pages</small>
                    <textarea aria-label="Chapter manuscript" className="studio2-empty-editor" placeholder="Or start typing your chapter here..." disabled={chapter.locked} value="" onChange={(event) => updateContent(event.target.value)} />
                  </div>}
            </div>
          </div>

          <nav className="studio2-chapter-nav" aria-label="Move between chapters">
            {insertedChapterId === chapter.id && <p className="studio2-chapter-nav-note">Draft added to this chapter.</p>}
            {index < chapters.length - 1
              ? <button className="studio2-next-chapter" onClick={goNextChapter}>Next Chapter <ChevronRight size={17} /></button>
              : <><span className="studio2-last-chapter">Last chapter</span><button className="studio2-next-chapter" onClick={() => { if (onShowBooks) onShowBooks(); else onBack(); }}>Back to My Books</button></>}
          </nav>

          {activeJob?.status === "running" && mobilePane === "write" && !chapterCards[0] && (
            <div className="studio2-progress-overlay"><GenerationProgressView job={activeJob} /></div>
          )}

          {chapterCards[0] && mobilePane === "write" && (
            <article className="studio2-overlay-card">
              <header>
                <span className="studio2-overlay-icon"><Sparkles size={13} /></span>
                <strong>Suggestion</strong>
                <span className={`studio2-source source-${chapterCards[0].source}`}>{aiSourceLabel(chapterCards[0], book.language)}</span>
              </header>
              <div className="studio2-overlay-preview" tabIndex={0} role="region" aria-label="Full suggestion text">
                {aiCardParagraphs(chapterCards[0].content).map((paragraph, paragraphIndex) => <p key={paragraphIndex}>{paragraph}</p>)}
              </div>
              <footer>
                <button className="studio2-overlay-insert" onClick={() => insertCard(chapterCards[0])}>Insert</button>
                <button className="studio2-overlay-discard" onClick={() => discardCard(chapterCards[0])}>Discard</button>
              </footer>
            </article>
          )}

          {insertedChapterId === chapter.id && mobilePane === "write" && (
            <div className="studio2-next-overlay" role="status">
              <p>Draft added to this chapter.</p>
              {index < chapters.length - 1
                ? <button className="studio2-next-chapter" onClick={goNextChapter}>Next Chapter <ChevronRight size={17} /></button>
                : <button className="studio2-next-chapter" onClick={() => { if (onShowBooks) onShowBooks(); else onBack(); }}>Back to My Books</button>}
              <button className="studio2-next-stay" onClick={() => setInsertedChapterId(null)}>Stay on this chapter</button>
            </div>
          )}
        </>}
      </main>

      <aside className="studio2-panel" aria-label="Chapter panel">
        <div className="studio2-pane-head">
          <div className="studio2-tabs" role="tablist" aria-label="Panel tabs">
            <button role="tab" aria-selected={panelTab === "ai"} className={panelTab === "ai" ? "active" : ""} onClick={() => setPanelTab("ai")}>AI{chapterCards.length ? ` (${chapterCards.length})` : ""}</button>
            <button role="tab" aria-selected={panelTab === "preview"} className={panelTab === "preview" ? "active" : ""} onClick={() => setPanelTab("preview")}>Preview</button>
            <button role="tab" aria-selected={panelTab === "checks"} className={panelTab === "checks" ? "active" : ""} onClick={() => setPanelTab("checks")}>Checks</button>
            <button role="tab" aria-selected={panelTab === "guide"} className={panelTab === "guide" ? "active" : ""} onClick={() => setPanelTab("guide")}>Guide</button>
          </div>
          <button aria-label="Hide panel" onClick={() => setRightOpen(false)}><PanelRightClose size={16} /></button>
        </div>

        {panelTab === "ai" && <div className="studio2-tab-body">
          <p className="studio2-panel-intro">Results arrive as cards. Insert or discard.</p>
          {aiError && <p className="studio2-ai-error" role="alert">{aiError}</p>}
          {activeJob?.status === "running" && <GenerationProgressView job={activeJob} />}
          {chapterCards.length > 0 && <div className="studio2-cards studio2-cards-top">
            {chapterCards.map((card) => <article className="studio2-card" key={card.id}>
              <header><strong>{card.actionLabel}</strong><span className={`studio2-source source-${card.source}`}>{aiSourceLabel(card, book.language)}</span></header>
              <dl className="studio2-card-meta">
                <div><dt>Quality</dt><dd>{card.qualityScore} / 100 · {qualityStatusLabel(card.qualityStatus)}</dd></div>
                <div><dt>Words</dt><dd>{card.wordsBefore.toLocaleString()} before · {card.wordsAfter.toLocaleString()} after</dd></div>
                {card.revised && <div><dt>Review</dt><dd>Revised once against the quality checks.</dd></div>}
              </dl>
              {card.qualityFlags.length > 0 && <ul className="studio2-card-flags">{card.qualityFlags.map((flag) => <li key={flag}>{explainQualityFlag(flag)}</li>)}</ul>}
              <div className="studio2-card-preview" tabIndex={0} role="region" aria-label="Full suggestion text">
                {aiCardParagraphs(card.content).map((paragraph, paragraphIndex) => <p key={paragraphIndex}>{paragraph}</p>)}
              </div>
              <footer>
                <button className="studio2-insert" onClick={() => insertCard(card)}>Insert</button>
                <button className="studio2-discard" onClick={() => discardCard(card)}>Discard</button>
              </footer>
            </article>)}
          </div>}
          <div className="studio2-action-list">
            {AI_ACTIONS.map((definition) => {
              const Icon = AI_ACTION_ICONS[definition.action];
              const disabled = Boolean(workingAction) || chapter.locked || (definition.needsContent && !chapter.content.trim());
              return <button key={definition.action} className="studio2-action" disabled={disabled} onClick={() => void generate(definition.action)}>
                <Icon size={15} /><span><strong>{workingAction === definition.action ? "Working..." : definition.label}</strong><small>{definition.description}</small></span>
              </button>;
            })}
          </div>
          {chapterCards.length === 0 && !aiError && <p className="studio2-cards-empty">No AI drafts waiting for this chapter.</p>}
          {aiCards.some((card) => card.chapterId !== chapter.id) && <p className="studio2-cards-note">Drafts for other chapters stay under those chapters.</p>}
        </div>}

        {panelTab === "preview" && <div className="studio2-tab-body">
          <div className="studio2-device-switch" role="tablist" aria-label="Preview device">
            <button role="tab" aria-selected={previewDevice === "paperback"} className={previewDevice === "paperback" ? "active" : ""} onClick={() => setPreviewDevice("paperback")}>Paperback</button>
            <button role="tab" aria-selected={previewDevice === "tablet"} className={previewDevice === "tablet" ? "active" : ""} onClick={() => setPreviewDevice("tablet")}>Tablet</button>
            <button role="tab" aria-selected={previewDevice === "phone"} className={previewDevice === "phone" ? "active" : ""} onClick={() => setPreviewDevice("phone")}>Phone</button>
          </div>
          <p className="studio2-panel-intro">Your chapter at {previewDevice} width.</p>
          <div className={`studio2-sheet device-${previewDevice}`} data-book-content>
            {preview.isEmpty
              ? <div className="studio2-sheet-empty"><p className="studio2-sheet-chapter">Chapter {preview.chapterNumber}</p><h3>{preview.title}</h3><p>This chapter has no text yet. When it does, it will appear here as a finished page.</p></div>
              : <>{preview.partTitle && <p className="studio2-sheet-part">{preview.partTitle}</p>}<p className="studio2-sheet-chapter">Chapter {preview.chapterNumber}</p><h3>{preview.title}</h3><span className="studio2-sheet-rule" />{preview.paragraphs.map((paragraph, paragraphIndex) => <p key={paragraphIndex} className={paragraphIndex === 0 ? "first" : ""}>{paragraph}</p>)}</>}
          </div>
        </div>}

        {panelTab === "checks" && <div className="studio2-tab-body">
          <div className="studio2-check-score"><strong>{checks.score}</strong><span>/ 100 · {qualityStatusLabel(checks.status)}</span></div>
          <div className="studio2-check-badges">
            <span className={`studio2-badge ${checks.flags.length === 0 ? "ok" : "warn"}`}>{checks.flags.length === 0 ? <><Check size={13} /> Quality clear</> : <><AlertTriangle size={13} /> {checks.flags.length} {checks.flags.length === 1 ? "issue" : "issues"}</>}</span>
            {originality && <span className={`studio2-badge ${originality.status === "clean" ? "ok" : "warn"}`}>{originality.status === "clean" ? <><Check size={13} /> Originality clear</> : <><AlertTriangle size={13} /> Originality needs attention</>}</span>}
          </div>
          <p className="studio2-panel-intro">{wordCount.toLocaleString()} of {targetWords.toLocaleString()} target words ({chapterPercent}%). {wordCount >= targetWords * .85 ? "Length target met." : `About ${Math.max(0, Math.ceil(targetWords * .85) - wordCount).toLocaleString()} more words to reach the minimum.`}</p>
          {checks.flags.length === 0
            ? <p className="studio2-checks-clean"><Check size={15} /> No issues found in this chapter.</p>
            : <ul className="studio2-check-list">{checks.flags.map((flag) => <li key={flag}><strong>{flag.replaceAll("_", " ")}</strong><p>{explainQualityFlag(flag)}</p></li>)}</ul>}
          <h3 className="studio2-checks-heading">Originality report</h3>
          {originality && originality.status === "clean"
            ? <p className="studio2-checks-clean"><Check size={15} /> No repeated passages, template text, or copied patterns found in this chapter.</p>
            : <ul className="studio2-check-list">{originality?.findings.map((finding, findingIndex) => <li key={`${finding.kind}-${findingIndex}`}><strong>{finding.kind === "template_phrase" ? "Studio template text" : finding.kind === "repeated_passage" ? "Repeated passage" : "Repeated inside this chapter"}</strong><p>{finding.detail}</p><p className="studio2-check-excerpt">{finding.excerpt}</p></li>)}</ul>}
          <p className="studio2-checks-note">Checks run as you type. A flagged chapter can be exported as a stamped draft, but not as the publish-ready book.</p>
        </div>}

        {panelTab === "guide" && <div className="studio2-tab-body">
          <h3 className="studio2-guide-title">What this chapter needs to do</h3>
          <p className="studio2-panel-intro">{chapter.summary}</p>
          <div className="context-section"><small>Outline</small><ol>{chapter.outline.map((point, pointIndex) => <li key={`${point}-${pointIndex}`}><span>{pointIndex + 1}</span>{point}</li>)}</ol></div>
          <div className="context-section"><small>Chapter-specific examples</small><ul className="example-bank">{(chapter.exampleBank || []).map((example) => <li key={example}>{example}</li>)}</ul></div>
          <div className="context-section"><small>Book DNA in use</small><dl><div><dt>Tone</dt><dd>{book.bookDna.tone}</dd></div><div><dt>Reader</dt><dd>{book.bookDna.audience}</dd></div><div><dt>Voice</dt><dd>{book.bookDna.voice}</dd></div></dl></div>
          <div className="studio2-guide-actions">
            <button onClick={onBlueprint}><BookOpen size={14} /> Open blueprint</button>
            <button onClick={onAuthorSuccess}><Sparkles size={14} /> Author success plan</button>
            <button className="danger" onClick={onDelete}><Trash2 size={14} /> Delete draft</button>
          </div>
        </div>}
      </aside>
    </div>

    <div className="studio2-mobilebar">
      <span className="studio2-mobilebar-words"><b>{wordCount.toLocaleString()}</b><span>Words in chapter</span></span>
      <span className="studio2-mobilebar-sp" />
      <button type="button" className="studio2-mobilebar-export" onClick={onExport}><Download size={13} /> Export</button>
      <button type="button" className="studio2-mobilebar-focus" onClick={() => setFocusMode((value) => !value)}>Focus</button>
      <button type="button" className={`studio2-mobilebar-checks ${checks.flags.length === 0 && originality?.status === "clean" ? "ok" : "warn"}`} onClick={() => openPanel("checks")}>
        {checks.flags.length === 0 && originality?.status === "clean"
          ? <><Check size={13} /> Checks clear</>
          : <><AlertTriangle size={13} /> {checks.flags.length + (originality && originality.status !== "clean" ? 1 : 0)} {(checks.flags.length + (originality && originality.status !== "clean" ? 1 : 0)) === 1 ? "issue" : "issues"}</>}
      </button>
    </div>

    <div className="studio2-pill" role="status" aria-label="Writing progress">
      <span>Chapter {chapter.chapterNumber}: {wordCount.toLocaleString()} / {targetWords.toLocaleString()} words</span>
      <span className="studio2-pill-bar"><span style={{ width: `${chapterPercent}%` }} /></span>
      <span>Book: {manuscriptWords.toLocaleString()} words</span>
    </div>

    <CommandPalette open={paletteOpen} actions={paletteActions} onClose={() => setPaletteOpen(false)} onRun={runPaletteAction} />
  </div>;
}
