"use client";

import { BrandMark } from "@/components/BrandMark";
import { AlertTriangle, BookOpenText, ChartLine, CircleHelp, LogIn, LogOut, Menu, PenLine, Plus, Rocket, Search, UserPlus, UserRound, X } from "@/lib/icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { calculateBookBudget, recalculateBook } from "@/lib/book-budget";
import { deleteBookFromState, loadStudioState, restoreBackupState, saveStudioState, type StudioSaveResult } from "@/lib/persistence";
import { generateCoverPrompt } from "@/lib/ai";
import { AUTH_ACCOUNTS_KEY, AUTH_SESSION_KEY, parseAccounts, parseSession, serializeSession, type AuthUser, type StoredAccount } from "@/lib/auth";
import { sampleBooks } from "@/lib/templates";
import { getGenreProfile } from "@/lib/genre-intelligence";
import type { BetaFeedback, Book, BookForm, BookTemplate, CreationPathId, ExportFormat } from "@/lib/types";
import { AuthorWorkspace } from "./AuthorWorkspace";
import { BetaFeedbackPanel } from "./BetaFeedbackPanel";
import { BlueprintView } from "./BlueprintView";
import { ChapterStudio } from "./ChapterStudio";
import { ExportCenter } from "./ExportCenter";
import { NewBookWizard } from "./NewBookWizard";
import { DeleteDraftModal } from "./DeleteDraftModal";
import { AuthDialog } from "./AuthDialog";
import { AuthorSuccessHub } from "./AuthorSuccessHub";
import { LanguageSelector } from "./i18n/I18nProvider";

type View = "workspace" | "blueprint" | "chapters" | "author_success";
type AuthMode = "signin" | "signup";

function hydrateBook(raw: Book): Book {
  const wordsPerPage = raw.wordsPerPage || 275;
  const targetPageCount = raw.targetPageCount || 180;
  const chapterCount = raw.chapters?.length || raw.chapterCount || 10;
  const targetWords = raw.targetWords || targetPageCount * wordsPerPage;
  const chapters = (raw.chapters || []).map((chapter) => ({ ...chapter, selectedTitle: chapter.selectedTitle || chapter.title, actualWordCount: chapter.actualWordCount ?? (chapter.content.trim() ? chapter.content.trim().split(/\s+/).length : 0) }));
  const genreProfile = raw.bookDna.genreProfile || getGenreProfile(raw.genre);
  return recalculateBook({
    ...raw,
    bookDna: { ...raw.bookDna, bookType: raw.bookDna.bookType || raw.genre, genreProfile, creativeMode: raw.bookDna.creativeMode || genreProfile.creativeMode, readerExperience: raw.bookDna.readerExperience || genreProfile.readerExpectation, narrativeMode: raw.bookDna.narrativeMode || genreProfile.narrativeStructure, requiredElements: raw.bookDna.requiredElements || genreProfile.requiredElements, forbiddenPatterns: raw.bookDna.forbiddenPatterns || genreProfile.forbiddenPatterns, toneGuidance: raw.bookDna.toneGuidance || genreProfile.toneGuidance, chapterStructureHint: raw.bookDna.chapterStructureHint || genreProfile.narrativeStructure, openingStyleOptions: raw.bookDna.openingStyleOptions || genreProfile.openingStyles },
    authorName: raw.authorName || "Author name needed",
    authorBio: raw.authorBio || "",
    wordsPerPage,
    targetWords,
    averageWordsPerChapter: raw.averageWordsPerChapter || Math.round(targetWords / chapterCount),
    actualWords: raw.actualWords || 0,
    actualEstimatedPages: raw.actualEstimatedPages || 0,
    qualityScore: raw.qualityScore ?? 0,
    exportHistory: raw.exportHistory || [],
    coverPrompt: raw.coverPrompt || "Professional cover concept pending review.",
    status: ["draft", "in_progress", "completed"].includes(raw.status as string) ? "drafting" : raw.status,
    deletedAt: raw.deletedAt || null,
    qualityFlags: raw.qualityFlags || [],
    chapters,
    versionHistory: raw.versionHistory || [],
  });
}

export function BookStudio() {
  const [books, setBooks] = useState<Book[]>(() => sampleBooks.map(hydrateBook));
  const [feedback, setFeedback] = useState<BetaFeedback[]>([]);
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [view, setView] = useState<View>("workspace");
  const [wizardOpen, setWizardOpen] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<BookTemplate | null>(null);
  const [creationPath, setCreationPath] = useState<CreationPathId>("start_from_idea");
  const [exportOpen, setExportOpen] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [bookQuery, setBookQuery] = useState("");
  const [lastSaved, setLastSaved] = useState("Not saved yet");
  const [bookToDelete, setBookToDelete] = useState<Book | null>(null);
  const [toast, setToast] = useState("");
  const [loadFailure, setLoadFailure] = useState<{ hasBackup: boolean } | null>(null);
  const [storageNotice, setStorageNotice] = useState("");
  const [accounts, setAccounts] = useState<StoredAccount[]>([]);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authMode, setAuthMode] = useState<AuthMode | null>(null);
  const booksRef = useRef(books);
  const feedbackRef = useRef(feedback);
  const storageReady = useRef(false);
  const activeBook = useMemo(() => books.find((book) => book.id === activeBookId), [books, activeBookId]);

  useEffect(() => { booksRef.current = books; }, [books]);
  useEffect(() => {
    if (!mobileMenu) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setMobileMenu(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileMenu]);
  useEffect(() => { feedbackRef.current = feedback; }, [feedback]);
  // Single write path for the whole studio. A failed write (full device,
  // unavailable storage) never throws: the in-memory library stays intact
  // and the user gets a plain notice instead of a silent stop.
  const persistState = (nextBooks: Book[], nextFeedback: BetaFeedback[]): StudioSaveResult => {
    const result = saveStudioState(localStorage, nextBooks, nextFeedback);
    if (!result.ok) setStorageNotice(result.reason === "quota"
      ? "Saving failed because this device's storage is full. Your work is still open here, but it is not saved on this device yet. Free up space on this device, then keep working and it will save again."
      : "Saving failed on this device. Your work is still open here, but it is not saved yet.");
    return result;
  };
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const loaded = loadStudioState(localStorage);
      if (loaded.status === "loaded") {
        setBooks(loaded.books.map(hydrateBook));
        setFeedback(loaded.feedback);
        storageReady.current = true;
      } else if (loaded.status === "failed") {
        // The saved library could not be read. The raw save is preserved
        // under its own key by loadStudioState. Start empty, keep autosave
        // OFF, and let the user choose: restore the backup or start fresh.
        // Nothing is written over the failed save until they choose.
        setBooks([]);
        setFeedback([]);
        setLoadFailure({ hasBackup: loaded.hasBackup });
      } else {
        storageReady.current = true;
      }
      const savedAccounts = parseAccounts(localStorage.getItem(AUTH_ACCOUNTS_KEY));
      const savedSession = parseSession(localStorage.getItem(AUTH_SESSION_KEY), savedAccounts);
      setAccounts(savedAccounts);
      setAuthUser(savedSession);
      setAuthMode(null);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    const save = () => {
      if (!storageReady.current) return;
      const result = persistState(booksRef.current, feedbackRef.current);
      if (result.ok) setLastSaved(`Autosaved ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
    };
    const interval = window.setInterval(save, 15_000);
    window.addEventListener("beforeunload", save);
    return () => { window.clearInterval(interval); window.removeEventListener("beforeunload", save); };
  }, []);

  const saveNow = (nextBooks = booksRef.current) => {
    const result = persistState(nextBooks, feedbackRef.current);
    if (result.ok) setLastSaved("Saved just now");
  };
  const restoreFromBackup = () => {
    const restored = restoreBackupState(localStorage);
    if (restored) {
      const hydrated = restored.books.map(hydrateBook);
      booksRef.current = hydrated;
      feedbackRef.current = restored.feedback;
      setBooks(hydrated);
      setFeedback(restored.feedback);
    }
    setLoadFailure(null);
    storageReady.current = true;
    setToast(restored ? "Your backup was restored. Your books are back." : "No readable backup was found. You can start fresh; your original saved data is still kept safe.");
    window.setTimeout(() => setToast(""), 4000);
  };
  const startFreshAfterLoadFailure = () => {
    // Explicit choice only. The preserved failed save stays under its own
    // key; the new empty library is what autosave writes from here on.
    setLoadFailure(null);
    storageReady.current = true;
    setToast("Started fresh. Your original saved data is still kept safe on this device.");
    window.setTimeout(() => setToast(""), 4000);
  };
  const requireAuthentication = (action: () => void) => {
    if (!authUser) {
      setAuthMode(accounts.length ? "signin" : "signup");
      setMobileMenu(false);
      return;
    }
    action();
  };
  const openBook = (book: Book, target: "blueprint" | "chapters") => requireAuthentication(() => { setActiveBookId(book.id); setView(target); window.scrollTo(0, 0); });
  const openAuthorSuccess = (book?: Book) => requireAuthentication(() => { const target = book || books.find((item) => !item.deletedAt); if (!target) { openWizard(); return; } setActiveBookId(target.id); setView("author_success"); setMobileMenu(false); window.scrollTo(0, 0); });
  const openWizard = (template?: BookTemplate) => requireAuthentication(() => { setCreationPath("start_from_idea"); setSelectedTemplate(template ?? null); setWizardOpen(true); });
  const openCreationPath = (path: CreationPathId) => requireAuthentication(() => { setCreationPath(path); setSelectedTemplate(null); setWizardOpen(true); });
  const requestDelete = (book: Book) => requireAuthentication(() => setBookToDelete(book));
  // Recalculation happens OUTSIDE any state updater: compute the next
  // library from the ref, set it as a plain value, then persist. Updater
  // functions must stay pure; doing the recalc and the save inside one let
  // React commit state and side effects at different times, which is what
  // made the tree and editor status labels lag the true status after an
  // AI insert (audit section 7).
  const updateBook = (next: Book) => {
    const recalculated = recalculateBook({ ...next, updatedAt: new Date().toISOString() });
    const updated = booksRef.current.map((book) => book.id === next.id ? recalculated : book);
    booksRef.current = updated;
    setBooks(updated);
    if (storageReady.current) {
      const result = persistState(updated, feedbackRef.current);
      if (result.ok) setLastSaved("Saved just now");
    }
  };
  const renameBook = (book: Book, title: string) => { updateBook({ ...book, title }); setToast("Book renamed."); window.setTimeout(() => setToast(""), 2500); };
  const duplicateBook = (book: Book) => requireAuthentication(() => {
    const now = new Date().toISOString();
    const id = `book-${Date.now()}`;
    const duplicate = hydrateBook({ ...book, id, title: `${book.title} — Copy`, status: "drafting", createdAt: now, updatedAt: now, archivedAt: null, exportHistory: [], chapters: book.chapters.map((chapter, index) => ({ ...chapter, id: `${id}-chapter-${index + 1}`, bookId: id, locked: false })) });
    const next = [duplicate, ...booksRef.current]; booksRef.current = next; setBooks(next); saveNow(next); setToast("Book duplicated. Your original is unchanged."); window.setTimeout(() => setToast(""), 3000);
  });
  const archiveBook = (book: Book) => requireAuthentication(() => {
    const next = booksRef.current.map((item) => item.id === book.id ? { ...item, archivedAt: new Date().toISOString(), updatedAt: new Date().toISOString() } : item);
    booksRef.current = next; setBooks(next); saveNow(next); setToast("Book archived and removed from your writing desk."); window.setTimeout(() => setToast(""), 3000);
  });
  const restoreBook = (book: Book) => requireAuthentication(() => {
    const next = booksRef.current.map((item) => item.id === book.id ? { ...item, deletedAt: null, archivedAt: null, status: item.chapters.length ? "drafting" as const : "blueprint" as const, updatedAt: new Date().toISOString() } : item);
    booksRef.current = next; setBooks(next); saveNow(next); setToast(`“${book.title}” restored to your writing desk.`); window.setTimeout(() => setToast(""), 3000);
  });
  const deleteBook = (permanent: boolean) => {
    if (!bookToDelete) return;
    const next = deleteBookFromState(booksRef.current, bookToDelete.id, permanent);
    booksRef.current = next;
    setBooks(next);
    saveNow(next);
    if (activeBookId === bookToDelete.id) { setActiveBookId(null); setView("workspace"); }
    setBookToDelete(null);
    setToast("Draft deleted from Books in Progress.");
    window.setTimeout(() => setToast(""), 3500);
  };
  const createBook = async (form: BookForm) => {
    const response = await fetch("/api/blueprint", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
    if (!response.ok) throw new Error("Blueprint failed");
    const data = await response.json();
    const budget = calculateBookBudget(form);
    const id = `book-${Date.now()}`;
    const now = new Date().toISOString();
    const base: Book = {
      id, projectType: form.projectType || "idea", originalManuscript: form.sourceText || undefined, language: form.language || "en", title: form.title, subtitle: form.subtitle || "", authorName: form.authorName, authorBio: form.authorBio,
      authorEmail: form.authorEmail, authorWebsite: form.authorWebsite, publisherCredit: form.publisherCredit,
      idea: form.idea, genre: form.genre, targetAudience: form.targetAudience, tone: form.tone, writingStyle: form.writingStyle,
      chapterCount: budget.chapterCount, targetPageCount: budget.targetPages, wordsPerPage: budget.wordsPerPage,
      targetWords: budget.targetWords, averageWordsPerChapter: budget.averageWordsPerChapter, actualWords: 0, actualEstimatedPages: 0, qualityScore: 100, exportHistory: [],
      chapterSizePreference: form.chapterSizePreference, aiAssistanceLevel: form.aiAssistanceLevel, status: "blueprint", progress: 0,
      updatedAt: now, createdAt: now, color: "gold", coverDirection: form.coverDirection, coverPrompt: "", useDesignedCover: true, exportCoverWithBook: true, chapters: data.chapters.map((chapter: Book["chapters"][number]) => ({ ...chapter, bookId: id })),
      bookDna: data.bookDna, confirmedCreativeIntent: form.confirmedCreativeIntent, creativeIntentReport: data.creativeIntentReport, genreAlignmentScore: data.genreAlignmentScore, genreWarnings: data.genreWarnings || [],
      versionHistory: [now],
    };
    const book = { ...base, coverPrompt: generateCoverPrompt(base) };
    const next = [book, ...booksRef.current];
    booksRef.current = next;
    setBooks(next);
    saveNow(next);
    setWizardOpen(false); setSelectedTemplate(null); openBook(book, "blueprint");
  };
  const submitFeedback = (entry: BetaFeedback) => { const next = [entry, ...feedbackRef.current]; feedbackRef.current = next; setFeedback(next); persistState(booksRef.current, next); };
  const recordExport = (format: ExportFormat) => { if (!activeBook) return; updateBook({ ...activeBook, status: "exported", exportHistory: [{ id: `export-${Date.now()}`, bookId: activeBook.id, format, status: "completed", fileUrl: "browser-download", errorMessage: "", createdAt: new Date().toISOString() }, ...(activeBook.exportHistory || [])] }); };
  const goWorkspace = () => { saveNow(); setView("workspace"); setActiveBookId(null); setExportOpen(false); };
  const goWorkspaceBooks = () => { saveNow(); setView("workspace"); setActiveBookId(null); setExportOpen(false); window.setTimeout(() => document.getElementById("books")?.scrollIntoView({ behavior: "smooth" }), 60); };
  const openWizardFromStudio = () => { setCreationPath("start_from_idea"); setSelectedTemplate(null); setWizardOpen(true); setView("workspace"); setActiveBookId(null); setExportOpen(false); };
  const finishAuthentication = (user: AuthUser, nextAccounts: StoredAccount[]) => {
    localStorage.setItem(AUTH_ACCOUNTS_KEY, JSON.stringify(nextAccounts));
    localStorage.setItem(AUTH_SESSION_KEY, serializeSession(user));
    setAccounts(nextAccounts);
    setAuthUser(user);
    setAuthMode(null);
    setToast(`Welcome${user.name ? `, ${user.name.split(" ")[0]}` : ""}. Your studio is ready.`);
    window.setTimeout(() => setToast(""), 3500);
  };
  const openAuth = (mode: AuthMode) => {
    setAuthMode(mode);
    setMobileMenu(false);
  };
  const signOut = () => {
    saveNow();
    localStorage.removeItem(AUTH_SESSION_KEY);
    setAuthUser(null);
    setAuthMode(null);
    setMobileMenu(false);
    setToast("You have signed out of this browser.");
    window.setTimeout(() => setToast(""), 3500);
  };
  const loadFailureNotice = loadFailure && <div className="modal-backdrop"><section className="delete-draft-modal storage-notice-modal" role="alertdialog" aria-modal="true" aria-labelledby="load-failure-title">
    <span className="delete-warning-icon"><AlertTriangle size={22} /></span>
    <p className="eyebrow">YOUR SAVED BOOKS</p>
    <h2 id="load-failure-title">Your saved books could not be read</h2>
    <p>Something went wrong reading the books saved in this browser. <strong>Your original saved data has been kept safe and has not been changed.</strong> Nothing will be saved over it until you choose what to do.</p>
    <div className="delete-modal-actions">
      {loadFailure.hasBackup && <button className="primary-button" onClick={restoreFromBackup}>Restore backup</button>}
      <button className="secondary-button" onClick={startFreshAfterLoadFailure}>Start fresh</button>
    </div>
  </section></div>;
  const storageFullNotice = storageNotice && <div className="storage-full-banner" role="alert"><p>{storageNotice}</p><button type="button" onClick={() => setStorageNotice("")}>Dismiss</button></div>;
  const projectManagementOverlays = <>{toast && <div className="success-toast" role="status">{toast}</div>}{bookToDelete && <DeleteDraftModal book={bookToDelete} onCancel={() => setBookToDelete(null)} onConfirm={deleteBook} />}{loadFailureNotice}{storageFullNotice}</>;
  const authenticationRequired = !authUser && authMode !== null;
  const authenticationGate = authenticationRequired && authMode && <AuthDialog mode={authMode} accounts={accounts} dismissible={false} onClose={() => undefined} onModeChange={setAuthMode} onAuthenticated={finishAuthentication} />;

  if (activeBook && view === "author_success") return <div className="auth-gate-shell"><div className={`auth-gated-content${authenticationRequired ? " is-locked" : ""}`} aria-hidden={authenticationRequired}><AuthorSuccessHub book={activeBook} onBack={goWorkspace} onSave={updateBook} />{projectManagementOverlays}</div>{authenticationGate}</div>;
  if (activeBook && view === "blueprint") return <div className="auth-gate-shell"><div className={`auth-gated-content${authenticationRequired ? " is-locked" : ""}`} aria-hidden={authenticationRequired}><BlueprintView book={activeBook} onBack={goWorkspace} onStartWriting={() => setView("chapters")} onChange={updateBook} onDelete={() => requestDelete(activeBook)} />{projectManagementOverlays}{exportOpen && <ExportCenter book={activeBook} onClose={() => setExportOpen(false)} onExported={recordExport} onUpdateBook={updateBook} />}</div>{authenticationGate}</div>;
  if (activeBook && view === "chapters") return <div className="auth-gate-shell"><div className={`auth-gated-content${authenticationRequired ? " is-locked" : ""}`} aria-hidden={authenticationRequired}><ChapterStudio book={activeBook} lastSaved={lastSaved} onSave={() => saveNow()} onBack={goWorkspace} onBlueprint={() => setView("blueprint")} onChange={updateBook} onExport={() => setExportOpen(true)} onExported={recordExport} onAuthorSuccess={() => setView("author_success")} onDelete={() => requestDelete(activeBook)} onShowBooks={goWorkspaceBooks} onNewBook={openWizardFromStudio} />{projectManagementOverlays}{exportOpen && <ExportCenter book={activeBook} onClose={() => setExportOpen(false)} onExported={recordExport} onUpdateBook={updateBook} />}</div>{authenticationGate}</div>;
  const visibleCount = books.filter((book) => !book.deletedAt && !book.archivedAt && book.status !== "deleted").length;
  const scrollToBooks = () => { setMobileMenu(false); document.getElementById("books")?.scrollIntoView({ behavior: "smooth" }); };
  const openHelp = () => { setMobileMenu(false); const launcher = document.querySelector<HTMLButtonElement>(".feedback-launcher"); if (launcher) launcher.click(); else document.querySelector<HTMLElement>(".feedback-panel")?.focus(); };
  return <div className="auth-gate-shell"><div className={`auth-gated-content${authenticationRequired ? " is-locked" : ""}`} aria-hidden={authenticationRequired}><div className="app-layout">{mobileMenu && <button className="app-nav-backdrop" type="button" aria-label="Close navigation" onClick={() => setMobileMenu(false)} />}<aside className="app-sidebar"><button className="brand app-brand" onClick={goWorkspace}><BrandMark /><span><strong>Clarity Loop</strong><small>BOOK STUDIO</small></span></button><button className="nav-drawer-button" type="button" aria-label={mobileMenu ? "Close navigation" : "Open navigation"} aria-expanded={mobileMenu} aria-controls="primary-navigation" onClick={() => setMobileMenu(!mobileMenu)}>{mobileMenu ? <X size={20} /> : <Menu size={20} />}</button><nav id="primary-navigation" className={`app-nav${mobileMenu ? " open" : ""}`} aria-label="Primary"><div className="app-nav-drawer-head"><span>Menu</span><button type="button" aria-label="Close navigation" onClick={() => setMobileMenu(false)}><X size={18} /></button></div><button className="active" onClick={() => { setMobileMenu(false); goWorkspace(); }}><PenLine size={16} /> Workspace</button><button onClick={scrollToBooks}><BookOpenText size={16} /> My Books</button><button onClick={() => { setMobileMenu(false); openWizard(); }}><Plus size={16} /> New Book</button><a className="app-nav-link" href="/market-intelligence"><ChartLine size={16} /> Market Intelligence</a><button onClick={() => openAuthorSuccess()}><Rocket size={16} /> Publishing Center</button><button onClick={openHelp}><CircleHelp size={16} /> Help</button><LanguageSelector compact id="mobile-language" /><div className="mobile-account-actions" aria-label="Account actions">{authUser ? <><span className="mobile-account-chip" title={authUser.email}><UserRound size={16} /><span><small>Signed in as</small>{authUser.name}</span></span><button className="auth-nav-button auth-signout" onClick={signOut}><LogOut size={16} /> Sign out</button></> : <><p>Save your studio and return to your books on this device.</p><div><button className="auth-nav-button" onClick={() => openAuth("signin")}><LogIn size={16} /> Sign in</button><button className="auth-nav-button auth-create" onClick={() => openAuth("signup")}><UserPlus size={16} /> Sign up</button></div></>}</div></nav><div className="app-sidebar-foot"><LanguageSelector inline id="sidebar-language" /><div className="auth-actions app-account">{authUser ? <><span className="account-chip" title={authUser.email}><UserRound size={15} /><span><small>Signed in</small>{authUser.name}</span></span><button className="auth-nav-button auth-signout" onClick={signOut}><LogOut size={15} /> Sign out</button></> : <><button className="auth-nav-button" onClick={() => openAuth("signin")}><LogIn size={15} /> Sign in</button><button className="auth-nav-button auth-create" onClick={() => openAuth("signup")}><UserPlus size={15} /> Create account</button></>}</div><span className="app-sidebar-meta">{visibleCount} {visibleCount === 1 ? "book" : "books"} in this studio</span><span className="app-sidebar-meta">{lastSaved}</span></div></aside><div className="app-main"><header className="app-topbar"><button className="menu-button" type="button" aria-label={mobileMenu ? "Close navigation" : "Open navigation"} aria-expanded={mobileMenu} aria-controls="primary-navigation" onClick={() => setMobileMenu(!mobileMenu)}>{mobileMenu ? <X /> : <Menu />}</button><h1>Workspace</h1><label className="app-search"><Search size={15} /><input type="search" value={bookQuery} onChange={(event) => setBookQuery(event.target.value)} placeholder="Search books" aria-label="Search books" /></label><button className="new-book-nav" onClick={() => openWizard()}><Plus size={15} /> New Book</button></header><AuthorWorkspace books={books} searchQuery={bookQuery} onOpen={openBook} onCreate={openWizard} onCreatePath={openCreationPath} onDelete={requestDelete} onAuthorSuccess={openAuthorSuccess} onRename={renameBook} onDuplicate={duplicateBook} onArchive={archiveBook} onRestore={restoreBook} /><footer className="app-footer"><p>Developed by <strong>ETL GIS Consulting LLC</strong></p><small>© ETL GIS Consulting LLC. All rights reserved.</small></footer></div></div><BetaFeedbackPanel books={books} onSubmit={submitFeedback} />{projectManagementOverlays}{wizardOpen && <NewBookWizard key={selectedTemplate?.id ?? "blank"} initialTemplate={selectedTemplate} initialPath={creationPath} onClose={() => { setWizardOpen(false); setSelectedTemplate(null); }} onCreate={createBook} />}</div>{authenticationGate}</div>;
}
