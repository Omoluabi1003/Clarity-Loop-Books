"use client";

import { BrandMark } from "@/components/BrandMark";
import { AlertTriangle, BookOpenText, ChartLine, CircleHelp, LogIn, LogOut, Menu, PenLine, Plus, Rocket, Search, UserRound, X } from "@/lib/icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { calculateBookBudget, recalculateBook } from "@/lib/book-budget";
import { buildUploadedChapters } from "@/lib/manuscript-intake";
import { deleteBookFromState, freeBookLimitReached, isSampleBook, loadStudioState, restoreBackupState, saveStudioState, type StudioSaveResult } from "@/lib/persistence";
import { clearLastPosition, loadLastPosition, saveLastPosition } from "@/lib/last-position";
import { generateCoverPrompt } from "@/lib/ai";
import { fetchCodeSession, isPaidTierSession, signOutOfCodeSession, type CodeSession } from "@/lib/code-session";
import { backupBookToVault, deleteVaultBook, fetchVaultStatus, restoreFromVault, VAULT_EXCLUDED_IDS, type VaultStatusResponse } from "@/lib/vault-client";
import { downloadsInPlan, planRestore, type RestorePlanItem } from "@/lib/vault-merge";
import { VaultPanel, type VaultBackupState } from "./VaultPanel";
import { sampleBooks } from "@/lib/templates";
import { refreshStudioSample } from "@/lib/sample-refresh";
import { resumePendingGenerations } from "@/lib/generation-jobs";
import { getGenreProfile } from "@/lib/genre-intelligence";
import type { BetaFeedback, Book, BookForm, BookTemplate, CreationPathId, ExportFormat } from "@/lib/types";
import { AuthorWorkspace } from "./AuthorWorkspace";
import { BetaFeedbackPanel } from "./BetaFeedbackPanel";
import { BlueprintView } from "./BlueprintView";
import { ChapterStudio } from "./ChapterStudio";
import { StudioDoorModal, type StudioDoor } from "./StudioDoorModal";
import { ExportCenter } from "./ExportCenter";
import { NewBookWizard } from "./NewBookWizard";
import { DeleteDraftModal } from "./DeleteDraftModal";
import { AuthDialog } from "./AuthDialog";
import { AuthorSuccessHub } from "./AuthorSuccessHub";
import { AuthorsWell } from "./AuthorsWell";
import { LanguageSelector } from "./i18n/I18nProvider";

type View = "workspace" | "blueprint" | "chapters" | "author_success" | "well";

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
    synopsis: raw.synopsis || "",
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
  // The chapter the author was last reading in a book, remembered on
  // this device so reopening the app returns them to their place
  // (audit item B6). Kept beside the persisted copy in lib/last-position.
  const [resumeChapter, setResumeChapter] = useState<{ bookId: string; chapterId: string } | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<BookTemplate | null>(null);
  const [creationPath, setCreationPath] = useState<CreationPathId>("start_from_idea");
  const [exportOpen, setExportOpen] = useState(false);
  const [studioDoor, setStudioDoor] = useState<StudioDoor | null>(null);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [bookQuery, setBookQuery] = useState("");
  const [lastSaved, setLastSaved] = useState("Not saved yet");
  const [bookToDelete, setBookToDelete] = useState<Book | null>(null);
  const [toast, setToast] = useState("");
  const [loadFailure, setLoadFailure] = useState<{ hasBackup: boolean } | null>(null);
  const [storageNotice, setStorageNotice] = useState("");
  const [codeSession, setCodeSession] = useState<CodeSession | null>(null);
  const [vaultStatus, setVaultStatus] = useState<VaultStatusResponse | null>(null);
  const [vaultBackupState, setVaultBackupState] = useState<VaultBackupState>({ kind: "idle" });
  const [restoreOffer, setRestoreOffer] = useState<RestorePlanItem[]>([]);
  const [restoring, setRestoring] = useState(false);
  const vaultBackedRef = useRef<Map<string, string>>(new Map());
  const vaultTimerRef = useRef<number | null>(null);
  const vaultCheckedForRef = useRef<string | null>(null);
  const vaultStatusRef = useRef<VaultStatusResponse | null>(null);
  const codeSessionRef = useRef<CodeSession | null>(null);
  const [signInOpen, setSignInOpen] = useState(false);
  const [signInNotice, setSignInNotice] = useState("");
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
    if (result.ok && storageReady.current) scheduleVaultBackup(nextBooks);
    return result;
  };
  // The Author's Vault sync. Quiet and debounced: after a save lands on
  // this device, the changed books are backed up under the signed-in
  // author's code. A book whose updatedAt matches the last backup is
  // never sent twice. Failures land in the Vault panel, never in the
  // author's way, and the on-device save always stands on its own.
  const runVaultBackup = async (library: Book[]) => {
    const session = codeSessionRef.current;
    if (!session || !vaultStatusRef.current?.enabled) return;
    const backed = vaultBackedRef.current;
    const present = new Set<string>();
    const changed = library.filter((book) => {
      if (VAULT_EXCLUDED_IDS.has(book.id)) return false;
      present.add(book.id);
      return backed.get(book.id) !== book.updatedAt;
    });
    const removed = [...backed.keys()].filter((id) => !present.has(id) && !library.some((book) => book.id === id));
    if (!changed.length && !removed.length) return;
    setVaultBackupState({ kind: "backing-up" });
    let failure = "";
    for (const book of changed) {
      const result = await backupBookToVault(book);
      if (result.ok) backed.set(book.id, book.updatedAt);
      else failure = result.error;
    }
    for (const id of removed) {
      if (await deleteVaultBook(id)) backed.delete(id);
    }
    if (failure) {
      setVaultBackupState({ kind: "failed", message: failure });
    } else {
      setVaultBackupState({ kind: "backed-up", at: new Date().toISOString() });
    }
    const fresh = await fetchVaultStatus();
    if (fresh) { setVaultStatus(fresh); vaultStatusRef.current = fresh; }
  };
  const scheduleVaultBackup = (library: Book[]) => {
    if (!codeSessionRef.current || !vaultStatusRef.current?.enabled) return;
    if (vaultTimerRef.current) window.clearTimeout(vaultTimerRef.current);
    vaultTimerRef.current = window.setTimeout(() => { void runVaultBackup(library); }, 4000);
  };
  // The panel tells the truth even signed out, so the Vault status is
  // fetched on load no matter what: the status route answers enabled
  // and signedIn without needing a session.
  const refreshVaultStatus = async () => {
    const status = await fetchVaultStatus();
    setVaultStatus(status);
    vaultStatusRef.current = status;
    return status;
  };
  // On sign-in (including a session found on load), check the Vault
  // once: seed what is already in step, back up what only exists here,
  // and offer the books that only exist there. The offer is a banner
  // the author answers; nothing is downloaded without their tap.
  const checkVaultForSession = async (session: CodeSession) => {
    if (vaultCheckedForRef.current === session.name) return;
    vaultCheckedForRef.current = session.name;
    const status = await fetchVaultStatus();
    setVaultStatus(status);
    vaultStatusRef.current = status;
    if (!status?.enabled || !status.signedIn) return;
    const plan = planRestore(booksRef.current, status.books, VAULT_EXCLUDED_IDS);
    for (const item of plan) {
      if (item.action === "keep-local") vaultBackedRef.current.set(item.bookId, item.localUpdatedAt || "");
    }
    const downloads = downloadsInPlan(plan);
    if (downloads.length) setRestoreOffer(downloads);
    if (plan.some((item) => item.action === "upload-local" || item.action === "keep-local")) {
      void runVaultBackup(booksRef.current);
    }
  };
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const loaded = loadStudioState(localStorage);
      // Return the author to the book, view, and chapter they left
      // open on this device, when that book is still on the shelf.
      // The studios' own Back buttons are the way back to the
      // Workspace from there (audit item B6).
      const restoreRememberedPlace = (candidates: Book[]) => {
        const position = loadLastPosition(localStorage);
        if (!position) return;
        const book = candidates.find((candidate) => candidate.id === position.bookId && !candidate.deletedAt && !candidate.archivedAt && candidate.status !== "deleted");
        if (!book) { clearLastPosition(localStorage); return; }
        setActiveBookId(book.id);
        setView(position.view);
        if (position.chapterId && book.chapters.some((chapter) => chapter.id === position.chapterId)) {
          setResumeChapter({ bookId: book.id, chapterId: position.chapterId });
        }
      };
      if (loaded.status === "loaded") {
        // Safe sample refresh: a stored library still holding the old
        // sample book in its untouched seeded state receives the current
        // sample; anything an author has edited is never touched (see
        // lib/sample-refresh.ts). The refresh runs BEFORE hydration so
        // the replacement seed is hydrated like any other book, and the
        // refreshed library is written back by the normal autosave, so
        // the swap happens exactly once.
        const hydrated = refreshStudioSample(loaded.books).map(hydrateBook);
        setBooks(hydrated);
        setFeedback(loaded.feedback);
        storageReady.current = true;
        restoreRememberedPlace(hydrated);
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
        restoreRememberedPlace(sampleBooks.map(hydrateBook));
      }
      void refreshVaultStatus();
      void fetchCodeSession().then((session) => {
        setCodeSession(session);
        codeSessionRef.current = session;
        if (session && storageReady.current) void checkVaultForSession(session);
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  // Remember the open book, view, and chapter on this device whenever
  // they change, so the next visit reopens in the same place (B6).
  useEffect(() => {
    if (!storageReady.current) return;
    if (!activeBookId || view === "workspace") return;
    saveLastPosition(localStorage, {
      bookId: activeBookId,
      view,
      ...(resumeChapter?.bookId === activeBookId ? { chapterId: resumeChapter.chapterId } : {}),
    });
  }, [activeBookId, view, resumeChapter]);
  /* Chapter writing that was cut off when the app or page closed is
     picked back up on load, and finished drafts that were waiting are
     restored, without the author tapping Write My Chapter again. */
  useEffect(() => { resumePendingGenerations(); }, []);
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
      const hydrated = refreshStudioSample(restored.books).map(hydrateBook);
      booksRef.current = hydrated;
      feedbackRef.current = restored.feedback;
      setBooks(hydrated);
      setFeedback(restored.feedback);
    }
    setLoadFailure(null);
    storageReady.current = true;
    if (codeSessionRef.current) void checkVaultForSession(codeSessionRef.current);
    setToast(restored ? "Your backup was restored. Your books are back." : "No readable backup was found. You can start fresh; your original saved data is still kept safe.");
    window.setTimeout(() => setToast(""), 4000);
  };
  const startFreshAfterLoadFailure = () => {
    // Explicit choice only. The preserved failed save stays under its own
    // key; the new empty library is what autosave writes from here on.
    setLoadFailure(null);
    storageReady.current = true;
    if (codeSessionRef.current) void checkVaultForSession(codeSessionRef.current);
    setToast("Started fresh. Your original saved data is still kept safe on this device.");
    window.setTimeout(() => setToast(""), 4000);
  };
  // The code is the account. The free studio (one book, blueprint, writing
  // studio, PDF export) works signed out; only starting a SECOND book asks
  // for a paid-tier code. Nothing here ever locks an author out of a book
  // they already have. The shipped sample is an example on the shelf and
  // never uses up the visitor's one free book.
  const paidStudio = isPaidTierSession(codeSession);
  const atFreeBookLimit = freeBookLimitReached(books, paidStudio);
  const openSignIn = (notice = "") => { setSignInNotice(notice); setSignInOpen(true); setMobileMenu(false); };
  const guardNewBook = (action: () => void) => {
    if (atFreeBookLimit) { openSignIn("The free studio holds one book. Sign in with your code to start another book. Your books stay right here either way."); return; }
    action();
  };
  const openBook = (book: Book, target: "blueprint" | "chapters") => { setActiveBookId(book.id); setView(target); window.scrollTo(0, 0); };
  const openBookExport = (book: Book) => { setActiveBookId(book.id); setView("chapters"); setExportOpen(true); window.scrollTo(0, 0); };
  const openAuthorSuccess = (book?: Book) => { const target = book || books.find((item) => !item.deletedAt && !isSampleBook(item)) || books.find((item) => !item.deletedAt); if (!target) { openWizard(); return; } setActiveBookId(target.id); setView("author_success"); setMobileMenu(false); window.scrollTo(0, 0); };  const openWizard = (template?: BookTemplate) => guardNewBook(() => { setCreationPath("start_from_idea"); setSelectedTemplate(template ?? null); setWizardOpen(true); });
  const openCreationPath = (path: CreationPathId) => guardNewBook(() => { setCreationPath(path); setSelectedTemplate(null); setWizardOpen(true); });
  const requestDelete = (book: Book) => setBookToDelete(book);
  // Recalculation happens OUTSIDE any state updater: compute the next
  // library from the ref, set it as a plain value, then persist. Updater
  // functions must stay pure; doing the recalc and the save inside one let
  // React commit state and side effects at different times, which is what
  // made the tree and editor status labels lag the true status after an
  // AI insert (audit section 7).
  const updateBook = (next: Book): StudioSaveResult | undefined => {
    const recalculated = recalculateBook({ ...next, updatedAt: new Date().toISOString() });
    const updated = booksRef.current.map((book) => book.id === next.id ? recalculated : book);
    booksRef.current = updated;
    setBooks(updated);
    if (storageReady.current) {
      const result = persistState(updated, feedbackRef.current);
      if (result.ok) setLastSaved("Saved just now");
      // The save result travels back to the caller so a screen that
      // promises something ("your cover is set") can check the promise
      // actually landed instead of saying so unconditionally. This
      // return was added by the cover-persistence fix (PR #103) and
      // lost in a later merge of this file; without it, Cover Studio
      // read every save as success, including saves device storage
      // had refused, and the cover was gone on the next refresh.
      return result;
    }
    return undefined;
  };
  const renameBook = (book: Book, title: string) => { updateBook({ ...book, title }); setToast("Book renamed."); window.setTimeout(() => setToast(""), 2500); };
  const duplicateBook = (book: Book) => guardNewBook(() => {
    const now = new Date().toISOString();
    const id = `book-${Date.now()}`;
    const duplicate = hydrateBook({ ...book, id, isSample: false, title: `${book.title} — Copy`, status: "drafting", createdAt: now, updatedAt: now, archivedAt: null, exportHistory: [], chapters: book.chapters.map((chapter, index) => ({ ...chapter, id: `${id}-chapter-${index + 1}`, bookId: id, locked: false })) });
    const next = [duplicate, ...booksRef.current]; booksRef.current = next; setBooks(next); saveNow(next); setToast("Book duplicated. Your original is unchanged."); window.setTimeout(() => setToast(""), 3000);
  });
  const archiveBook = (book: Book) => {
    const next = booksRef.current.map((item) => item.id === book.id ? { ...item, archivedAt: new Date().toISOString(), updatedAt: new Date().toISOString() } : item);
    booksRef.current = next; setBooks(next); saveNow(next); setToast("Book archived and removed from your writing desk."); window.setTimeout(() => setToast(""), 3000);
  };
  const restoreBook = (book: Book) => {
    const next = booksRef.current.map((item) => item.id === book.id ? { ...item, deletedAt: null, archivedAt: null, status: item.chapters.length ? "drafting" as const : "blueprint" as const, updatedAt: new Date().toISOString() } : item);
    booksRef.current = next; setBooks(next); saveNow(next); setToast(`“${book.title}” restored to your writing desk.`); window.setTimeout(() => setToast(""), 3000);
  };
  const deleteBook = (permanent: boolean) => {
    if (!bookToDelete) return;
    const next = deleteBookFromState(booksRef.current, bookToDelete.id, permanent);
    booksRef.current = next;
    setBooks(next);
    saveNow(next);
    if (activeBookId === bookToDelete.id) { setActiveBookId(null); setView("workspace"); }
    if (resumeChapter?.bookId === bookToDelete.id) { setResumeChapter(null); clearLastPosition(localStorage); }
    setBookToDelete(null);
    setToast("Draft deleted from Books in Progress.");
    window.setTimeout(() => setToast(""), 3500);
  };
  const createBook = async (form: BookForm) => {
    if (atFreeBookLimit) { setWizardOpen(false); openSignIn("The free studio holds one book. Sign in with your code to start another book. Your books stay right here either way."); return; }
    // An uploaded manuscript was read in the wizard. Its full text is never
    // sent to the blueprint endpoint, which caps request bodies well below
    // a real manuscript; the blueprint still supplies the book DNA and the
    // identity report, and the book's chapters are built locally from the
    // author's own words below.
    const uploaded = form.uploadedManuscript;
    const blueprintForm: BookForm = uploaded
      ? { ...form, uploadedManuscript: undefined, sourceText: `Uploaded manuscript: ${uploaded.fileName} (${uploaded.wordCount.toLocaleString()} words in ${uploaded.chapters.length} chapter${uploaded.chapters.length === 1 ? "" : "s"})` }
      : form;
    const response = await fetch("/api/blueprint", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(blueprintForm) });
    if (!response.ok) throw new Error("Blueprint failed");
    const data = await response.json();
    const budget = calculateBookBudget(form);
    const id = `book-${Date.now()}`;
    const now = new Date().toISOString();
    const chapters = uploaded
      ? buildUploadedChapters(uploaded, id, budget.wordsPerPage)
      : data.chapters.map((chapter: Book["chapters"][number]) => ({ ...chapter, bookId: id }));
    const base: Book = {
      id, projectType: form.projectType || "idea", originalManuscript: form.sourceText || undefined, language: form.language || "en", title: form.title, subtitle: form.subtitle || "", authorName: form.authorName, authorBio: form.authorBio,
      authorEmail: form.authorEmail, authorWebsite: form.authorWebsite, publisherCredit: form.publisherCredit,
      idea: form.idea, genre: form.genre, targetAudience: form.targetAudience, tone: form.tone, writingStyle: form.writingStyle,
      chapterCount: uploaded ? uploaded.chapters.length : budget.chapterCount, targetPageCount: budget.targetPages, wordsPerPage: budget.wordsPerPage,
      targetWords: budget.targetWords, averageWordsPerChapter: budget.averageWordsPerChapter, actualWords: uploaded ? uploaded.wordCount : 0, actualEstimatedPages: uploaded ? Math.max(1, Math.ceil(uploaded.wordCount / budget.wordsPerPage)) : 0, qualityScore: 100, exportHistory: [],
      chapterSizePreference: form.chapterSizePreference, aiAssistanceLevel: form.aiAssistanceLevel, status: "blueprint", progress: 0,
      updatedAt: now, createdAt: now, color: "gold", coverDirection: form.coverDirection, coverPrompt: "", useDesignedCover: true, exportCoverWithBook: true, chapters,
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
  /* A finished translation joins the shelf as its own book. It is not
     held to the free book limit: the translation code is the paid unlock,
     and refusing the copy here would strand work the author already
     paid to create. */
  const addBook = (book: Book) => {
    const next = [book, ...booksRef.current];
    booksRef.current = next;
    setBooks(next);
    saveNow(next);
    setToast(`"${book.title}" is on your shelf.`);
    window.setTimeout(() => setToast(""), 5000);
  };
  const submitFeedback = (entry: BetaFeedback) => { const next = [entry, ...feedbackRef.current]; feedbackRef.current = next; setFeedback(next); persistState(booksRef.current, next); };
  const recordExport = (format: ExportFormat, draft = false) => { if (!activeBook) return; updateBook({ ...activeBook, status: "exported", exportHistory: [{ id: `export-${Date.now()}`, bookId: activeBook.id, format, status: "completed", fileUrl: "browser-download", errorMessage: "", createdAt: new Date().toISOString(), draft }, ...(activeBook.exportHistory || [])] }); };
  const goWorkspace = () => { saveNow(); setView("workspace"); setActiveBookId(null); setExportOpen(false); };
  const goWorkspaceBooks = () => { saveNow(); setView("workspace"); setActiveBookId(null); setExportOpen(false); window.setTimeout(() => document.getElementById("books")?.scrollIntoView({ behavior: "smooth" }), 60); };
  const openWizardFromStudio = () => { setCreationPath("start_from_idea"); setSelectedTemplate(null); setWizardOpen(true); setView("workspace"); setActiveBookId(null); setExportOpen(false); };
  const finishSignIn = (session: CodeSession, notice?: string) => {
    setCodeSession(session);
    codeSessionRef.current = session;
    if (storageReady.current) void checkVaultForSession(session);
    setSignInOpen(false);
    setSignInNotice("");
    setToast(notice || `Welcome${session.name ? `, ${session.name.split(" ")[0]}` : ""}. Your studio is ready.`);
    window.setTimeout(() => setToast(""), 4500);
  };
  const doRestoreFromVault = async () => {
    if (!vaultStatusRef.current) return;
    setRestoring(true);
    const outcome = await restoreFromVault(booksRef.current, vaultStatusRef.current);
    setRestoring(false);
    setRestoreOffer([]);
    if (outcome.restoredTitles.length || outcome.replacedTitles.length) {
      booksRef.current = outcome.books;
      setBooks(outcome.books);
      persistState(outcome.books, feedbackRef.current);
      for (const book of outcome.books) vaultBackedRef.current.set(book.id, book.updatedAt);
      const parts: string[] = [];
      if (outcome.restoredTitles.length) parts.push(`Restored from the Vault: ${outcome.restoredTitles.join(", ")}.`);
      if (outcome.replacedTitles.length) parts.push(`The Vault copy was newer, so it replaced the copy on this device for: ${outcome.replacedTitles.join(", ")}. The older copy's date is noted in each book's version history.`);
      if (outcome.failedTitles.length) parts.push(`These could not be downloaded and were left as they are: ${outcome.failedTitles.join(", ")}.`);
      setToast(parts.join(" "));
    } else if (outcome.failedTitles.length) {
      setToast(`The Vault books could not be downloaded just now: ${outcome.failedTitles.join(", ")}. Your books on this device are unchanged.`);
    } else {
      setToast("Your books on this device are already the newest copies. Nothing needed restoring.");
    }
    window.setTimeout(() => setToast(""), 6000);
    const fresh = await fetchVaultStatus();
    if (fresh) { setVaultStatus(fresh); vaultStatusRef.current = fresh; }
  };
  const signOut = () => {
    saveNow();
    void signOutOfCodeSession();
    setCodeSession(null);
    codeSessionRef.current = null;
    vaultCheckedForRef.current = null;
    vaultBackedRef.current = new Map();
    void refreshVaultStatus();
    setRestoreOffer([]);
    setVaultBackupState({ kind: "idle" });
    setMobileMenu(false);
    setToast("You have signed out. Your books stay on this device.");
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
  const signInDialog = signInOpen && <AuthDialog notice={signInNotice || undefined} onClose={() => { setSignInOpen(false); setSignInNotice(""); }} onSignedIn={finishSignIn} />;

  if (activeBook && view === "author_success") return <div className="auth-gate-shell"><div className="auth-gated-content"><AuthorSuccessHub book={activeBook} onBack={goWorkspace} onSave={updateBook} />{projectManagementOverlays}</div>{signInDialog}</div>;
  if (activeBook && view === "well") return <div className="auth-gate-shell"><div className="auth-gated-content"><AuthorsWell book={activeBook} onBack={goWorkspace} onChange={updateBook} />{projectManagementOverlays}</div>{signInDialog}</div>;
  if (activeBook && view === "blueprint") return <div className="auth-gate-shell"><div className="auth-gated-content"><BlueprintView book={activeBook} onBack={goWorkspace} onStartWriting={() => setView("chapters")} onChange={updateBook} onDelete={() => requestDelete(activeBook)} onWell={() => setView("well")} onExport={() => setExportOpen(true)} onOpenCover={() => setStudioDoor("cover")} onOpenAudiobook={() => setStudioDoor("audiobook")} onOpenTranslation={() => setStudioDoor("translation")} />{projectManagementOverlays}{exportOpen && <ExportCenter book={activeBook} onClose={() => setExportOpen(false)} onExported={recordExport} onUpdateBook={updateBook} onAddBook={addBook} />}{studioDoor && <StudioDoorModal book={activeBook} door={studioDoor} onClose={() => setStudioDoor(null)} onUpdateBook={updateBook} onAddBook={addBook} />}</div>{signInDialog}</div>;
  if (activeBook && view === "chapters") return <div className="auth-gate-shell"><div className="auth-gated-content"><ChapterStudio book={activeBook} lastSaved={lastSaved} initialChapterId={resumeChapter?.bookId === activeBook.id ? resumeChapter.chapterId : undefined} onChapterChange={(chapterId) => setResumeChapter({ bookId: activeBook.id, chapterId })} onSave={() => saveNow()} onBack={goWorkspace} onBlueprint={() => setView("blueprint")} onChange={updateBook} onExport={() => setExportOpen(true)} onExported={recordExport} onAuthorSuccess={() => setView("author_success")} onDelete={() => requestDelete(activeBook)} onShowBooks={goWorkspaceBooks} onNewBook={openWizardFromStudio} onWell={() => setView("well")} onOpenCover={() => setStudioDoor("cover")} onOpenAudiobook={() => setStudioDoor("audiobook")} onOpenTranslation={() => setStudioDoor("translation")} />{projectManagementOverlays}{exportOpen && <ExportCenter book={activeBook} onClose={() => setExportOpen(false)} onExported={recordExport} onUpdateBook={updateBook} onAddBook={addBook} />}{studioDoor && <StudioDoorModal book={activeBook} door={studioDoor} onClose={() => setStudioDoor(null)} onUpdateBook={updateBook} onAddBook={addBook} />}</div>{signInDialog}</div>;
  const visibleOwnBooks = books.filter((book) => !book.deletedAt && !book.archivedAt && book.status !== "deleted" && !isSampleBook(book));
  const visibleCount = visibleOwnBooks.length;
  const sampleOnShelf = books.some((book) => !book.deletedAt && !book.archivedAt && book.status !== "deleted" && isSampleBook(book));
  const scrollToBooks = () => { setMobileMenu(false); document.getElementById("books")?.scrollIntoView({ behavior: "smooth" }); };
  const openHelp = () => { setMobileMenu(false); const launcher = document.querySelector<HTMLButtonElement>(".feedback-launcher"); if (launcher) launcher.click(); else document.querySelector<HTMLElement>(".feedback-panel")?.focus(); };
  return <div className="auth-gate-shell"><div className="auth-gated-content"><div className="app-layout">{mobileMenu && <button className="app-nav-backdrop" type="button" aria-label="Close navigation" onClick={() => setMobileMenu(false)} />}<aside className="app-sidebar"><button className="brand app-brand" onClick={goWorkspace}><BrandMark /><span><strong>Clarity Loop</strong><small>BOOK STUDIO</small></span></button><button className="nav-drawer-button" type="button" aria-label={mobileMenu ? "Close navigation" : "Open navigation"} aria-expanded={mobileMenu} aria-controls="primary-navigation" onClick={() => setMobileMenu(!mobileMenu)}>{mobileMenu ? <X size={20} /> : <Menu size={20} />}</button><nav id="primary-navigation" className={`app-nav${mobileMenu ? " open" : ""}`} aria-label="Primary"><div className="app-nav-drawer-head"><span>Menu</span><button type="button" aria-label="Close navigation" onClick={() => setMobileMenu(false)}><X size={18} /></button></div><button className="active" onClick={() => { setMobileMenu(false); goWorkspace(); }}><PenLine size={16} /> Workspace</button><button onClick={scrollToBooks}><BookOpenText size={16} /> My Books</button><button onClick={() => { setMobileMenu(false); openWizard(); }}><Plus size={16} /> New Book</button><a className="app-nav-link" href="/market-intelligence"><ChartLine size={16} /> Market Intelligence</a><button onClick={() => openAuthorSuccess()}><Rocket size={16} /> Publishing Center</button><button onClick={openHelp}><CircleHelp size={16} /> Help</button><LanguageSelector compact id="mobile-language" /><div className="mobile-account-actions" aria-label="Account actions">{codeSession ? <><span className="mobile-account-chip"><UserRound size={16} /><span><small>Signed in as</small>{codeSession.name}</span></span><span className="mobile-account-chip"><small>{paidStudio ? "Full studio" : "Free studio"}</small></span><button className="auth-nav-button auth-signout" onClick={signOut}><LogOut size={16} /> Sign out</button></> : <><p>Your books live on this device. A code unlocks the full studio.</p><div><button className="auth-nav-button" onClick={() => openSignIn()}><LogIn size={16} /> Sign in with a code</button></div></>}</div></nav><div className="app-sidebar-foot"><LanguageSelector inline id="sidebar-language" /><div className="auth-actions app-account">{codeSession ? <><span className="account-chip"><UserRound size={15} /><span><small>Signed in</small>{codeSession.name}</span></span><span className="account-chip"><small>{paidStudio ? "Full studio" : "Free studio"}</small></span><button className="auth-nav-button auth-signout" onClick={signOut}><LogOut size={15} /> Sign out</button></> : <><button className="auth-nav-button" onClick={() => openSignIn()}><LogIn size={15} /> Sign in with a code</button></>}</div><span className="app-sidebar-meta">{visibleCount} {visibleCount === 1 ? "book" : "books"} of your own in this studio</span>{sampleOnShelf && <span className="app-sidebar-meta">Plus the sample book, as an example</span>}<span className="app-sidebar-meta">{lastSaved}</span></div></aside><div className="app-main"><header className="app-topbar"><button className="menu-button" type="button" aria-label={mobileMenu ? "Close navigation" : "Open navigation"} aria-expanded={mobileMenu} aria-controls="primary-navigation" onClick={() => setMobileMenu(!mobileMenu)}>{mobileMenu ? <X /> : <Menu />}</button><h1>Workspace</h1><label className="app-search"><Search size={15} /><input type="search" value={bookQuery} onChange={(event) => setBookQuery(event.target.value)} placeholder="Search books" aria-label="Search books" /></label><button className="new-book-nav" onClick={() => openWizard()}><Plus size={15} /> New Book</button></header>{restoreOffer.length > 0 && <div className="vault-panel-wrap"><section className="vault-restore-banner" role="alert"><div><strong>Your Vault holds {restoreOffer.length === 1 ? "a book" : `${restoreOffer.length} books`} that {restoreOffer.length === 1 ? "is" : "are"} not on this device, or newer than the copy here.</strong><p>{restoreOffer.map((item) => item.title).join(", ")}. Restoring brings {restoreOffer.length === 1 ? "it" : "them"} down to this device. Where both sides have the book, the newer copy is kept, and you will be told which one won. Nothing on this device is deleted.</p></div><div className="vault-restore-actions"><button type="button" className="primary-button" onClick={() => void doRestoreFromVault()} disabled={restoring}>{restoring ? "Restoring..." : "Restore from the Vault"}</button><button type="button" className="secondary-button" onClick={() => setRestoreOffer([])}>Not now</button></div></section></div>}<div className="vault-panel-wrap"><VaultPanel status={vaultStatus} signedIn={Boolean(codeSession)} backupState={vaultBackupState} restoring={restoring} onRestore={() => void doRestoreFromVault()} /></div><AuthorWorkspace books={books} searchQuery={bookQuery} onOpen={openBook} onCreate={openWizard} onCreatePath={openCreationPath} onDelete={requestDelete} onAuthorSuccess={openAuthorSuccess} onRename={renameBook} onDuplicate={duplicateBook} onArchive={archiveBook} onRestore={restoreBook} /><footer className="app-footer"><p>Developed by <strong>ETL GIS Consulting LLC</strong></p><small>Your books are saved in this browser and stay editable at every step.</small><small>© ETL GIS Consulting LLC. All rights reserved.</small></footer></div></div><BetaFeedbackPanel books={books} onSubmit={submitFeedback} />{projectManagementOverlays}<nav className="app-tabbar" aria-label="App"><button className="active" onClick={goWorkspace}><PenLine size={20} /><span>Workspace</span></button><button onClick={scrollToBooks}><BookOpenText size={20} /><span>Books</span></button><button className="tabbar-new" onClick={() => openWizard()} aria-label="Start a new book"><Plus size={22} /><span>New</span></button><button onClick={() => openAuthorSuccess()}><Rocket size={20} /><span>Publish</span></button><button onClick={() => setMobileMenu(true)} aria-expanded={mobileMenu} aria-controls="primary-navigation"><Menu size={20} /><span>Menu</span></button></nav>{wizardOpen && <NewBookWizard key={selectedTemplate?.id ?? "blank"} initialTemplate={selectedTemplate} initialPath={creationPath} onClose={() => { setWizardOpen(false); setSelectedTemplate(null); }} onCreate={createBook} />}</div>{signInDialog}</div>;
}
