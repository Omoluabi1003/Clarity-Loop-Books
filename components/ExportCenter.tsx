import { AlertTriangle, Check, DocxFile, Download, LoaderCircle, Pencil, PdfFile, Save, ShieldCheck, Sparkles, Upload, X } from "@/lib/icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { getCompletionReadiness, getPublishingReadiness } from "@/lib/book-budget";
import { checkFinishedBookCompleteness } from "@/lib/finished-book";
import { resolveBookSynopsis } from "@/lib/manuscript";
import { analyzeBookOriginality } from "@/lib/originality";
import { AudiobookStudio } from "./AudiobookStudio";
import { CoverStudio } from "./CoverStudio";
import { TranslationStudio } from "./TranslationStudio";
import type { StudioSaveResult } from "@/lib/persistence";
import { FinishedBookPreview } from "./FinishedBookPreview";
import { anchorDownload, canShareFile, fileFromBlob, isStandaloneDisplayMode, shareBlobFile } from "@/lib/file-delivery";
import { prepareBookForExport, readExportError } from "@/lib/export-payload";
import type { Book, ExportFormat } from "@/lib/types";

export function ExportCenter({ book, onClose, onExported, onUpdateBook, onAddBook }: { book: Book; onClose: () => void; onExported?: (format: ExportFormat, draft?: boolean) => void; onUpdateBook?: (book: Book) => StudioSaveResult | void; onAddBook?: (book: Book) => void }) {
  const [working, setWorking] = useState<string | null>(null); const [error, setError] = useState("");
  const readiness = getPublishingReadiness(book); const blocked = readiness.exportReadinessStatus === "blocked";
  const originality = useMemo(() => analyzeBookOriginality(book), [book]);
  const publishBlocked = blocked || !originality.clean;
  const [readyFile, setReadyFile] = useState<{ url: string; filename: string; blob: Blob } | null>(null);
  const readyUrlRef = useRef<string | null>(null);
  const readyRef = useRef<HTMLDivElement | null>(null);
  const errorRef = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => { if (error) errorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }); }, [error]);
  useEffect(() => { if (readyFile) readyRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }); }, [readyFile]);
  useEffect(() => () => { if (readyUrlRef.current) URL.revokeObjectURL(readyUrlRef.current); }, []);
  const download = async (format: "pdf" | "docx", draft = false) => { if (working) return; if (!draft && publishBlocked) { setError(!originality.clean ? `Publish-ready export is paused: the originality report flags chapter ${originality.flaggedChapterNumbers.join(", ")}. Fix the flagged passages in the report above, or download a stamped draft below.` : `Publish-ready export is paused: ${readiness.blockers[0] || "the publishing checks above are not passed yet."} You can still download a stamped draft below.`); return; } setWorking(`${format}${draft ? "-draft" : ""}`); setError(""); setReadyFile(null); try { const exportBook = await prepareBookForExport(book); const response = await fetch("/api/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ book: exportBook, format, draft }) }); if (!response.ok) { throw new Error(await readExportError(response)); } const blob = await response.blob(); const disposition = response.headers.get("Content-Disposition") || ""; const filename = disposition.match(/filename="([^"]+)"/)?.[1] || `${book.title}.${format}`; if (readyUrlRef.current) URL.revokeObjectURL(readyUrlRef.current); const url = URL.createObjectURL(blob); readyUrlRef.current = url; setReadyFile({ url, filename, blob }); let delivered = false; if (isStandaloneDisplayMode()) { delivered = await shareBlobFile(blob, filename); } if (!delivered) { anchorDownload(url, filename, { keepUrl: true }); } onExported?.(format, draft); } catch (reason) { setError(reason instanceof Error ? reason.message : "Export failed. Your project remains saved."); } finally { setWorking(null); } };
  // The ring is the completion readiness: finished chapters carry the
  // weight, so a book with one of ten chapters passed reads as early.
  // The old average let cover presence and a quality score flatter a
  // barely started book into the seventies (audit item L5).
  const score = getCompletionReadiness(book).percent;
  const flaggedReports = originality.chapters.filter((chapter) => chapter.status === "flagged");
  const completeness = checkFinishedBookCompleteness(book);
  const missingFrontMatter = completeness.pieces.filter((piece) => (piece.id === "synopsis" || piece.id === "author_bio") && piece.status === "missing");
  const resolvedSynopsis = useMemo(() => resolveBookSynopsis(book), [book]);
  const [editingPiece, setEditingPiece] = useState<"synopsis" | "author_bio" | null>(null);
  const [synopsisDraft, setSynopsisDraft] = useState("");
  const [bioDraft, setBioDraft] = useState("");
  const openEditor = (piece: "synopsis" | "author_bio") => {
    if (piece === "synopsis") setSynopsisDraft(book.synopsis?.trim() ? book.synopsis : resolvedSynopsis?.text || "");
    if (piece === "author_bio") setBioDraft(book.authorBio || "");
    setEditingPiece(piece);
  };
  const savePiece = () => {
    if (!onUpdateBook || !editingPiece) return;
    if (editingPiece === "synopsis") onUpdateBook({ ...book, synopsis: synopsisDraft.trim() });
    if (editingPiece === "author_bio") onUpdateBook({ ...book, authorBio: bioDraft.trim() });
    setEditingPiece(null);
  };
  return <div className="modal-backdrop"><section className="export-modal" role="dialog" aria-modal="true" aria-label="Export center">
    <div className="export-header"><div><p className="eyebrow">PUBLISHING CENTER</p><h2>Export your book</h2><p>{book.title} by {book.authorName}</p></div><button aria-label="Close export center" onClick={onClose}><X /></button></div>
    <div className="readiness-card"><div className="readiness-ring"><strong>{score}%</strong><small>complete</small></div><div><h3>{publishBlocked ? "Publishing checks need attention" : "Your book is ready to export"}</h3><p>{readiness.cleanWords.toLocaleString()} clean words of {readiness.targetWords.toLocaleString()} target · {readiness.completedChapters} of {readiness.chapterCount} chapters passed.</p><span>{"Internal estimate from this book's own state: finished chapters, length, cover, and author pages. It is not a market judgement."}</span><span><ShieldCheck size={14} /> Status: {readiness.readinessStatus.replaceAll("_", " ")}</span>{[...readiness.blockers, ...readiness.warnings].map((message) => <span className="readiness-warning" key={message}><AlertTriangle size={14} /> {message}</span>)}</div></div>
    <div className="publishing-metrics"><div><small>COVER</small><strong>{readiness.coverStatus.replaceAll("_", " ")}</strong></div><div><small>CLEAN LENGTH</small><strong>{readiness.cleanLengthAccuracyPercent}%</strong></div><div><small>REPETITION RISK</small><strong>{readiness.repetitionRisk}</strong></div><div><small>PROMPT LEAKAGE</small><strong>{readiness.promptLeakageDetected ? "detected" : "clear"}</strong></div></div>
    <div className="readiness-card originality-card"><div><h3>Originality report</h3>{originality.clean ? <p><Check size={14} /> No repeated passages, studio template text, or copied patterns found in any chapter.</p> : <><p>Publish-ready export is paused until these chapters are fixed. A stamped draft stays available below.</p>{flaggedReports.map((report) => <div key={report.chapterId} className="originality-chapter"><strong>Chapter {report.chapterNumber}</strong>{report.findings.map((finding, findingIndex) => <span className="readiness-warning" key={findingIndex}><AlertTriangle size={14} /> {finding.detail}</span>)}</div>)}</>}</div></div>
    <div className="finished-check-card"><div><h3>Finished book check</h3><p>{completeness.allPresent ? "Every part of a finished book is in place." : `${completeness.presentCount} of ${completeness.totalCount} parts are in place. You can still export with a part missing. The file will carry what the book has today.`}</p><ul className="finished-check-list">{completeness.pieces.map((piece) => <li key={piece.id} className={piece.status === "missing" ? "missing" : ""}>{piece.status === "missing" ? <AlertTriangle size={14} /> : <Check size={14} />}<span><strong>{piece.label}.</strong> {piece.detail}</span>{onUpdateBook && (piece.id === "synopsis" || piece.id === "author_bio") && piece.status !== "present" && <button type="button" className="finished-fix-button" onClick={() => openEditor(piece.id as "synopsis" | "author_bio")}><Pencil size={12} /> {piece.id === "synopsis" ? "Write your synopsis" : "Write your About the Author"}</button>}</li>)}</ul>
    {editingPiece && onUpdateBook && <div className="finished-edit"><label>{editingPiece === "synopsis" ? "Your synopsis" : "About the Author"}<textarea value={editingPiece === "synopsis" ? synopsisDraft : bioDraft} onChange={(event) => editingPiece === "synopsis" ? setSynopsisDraft(event.target.value) : setBioDraft(event.target.value)} rows={7} placeholder={editingPiece === "synopsis" ? "Tell a reader, in your own words, what this book is about and why it matters." : "Tell the reader who you are and why you wrote this book."} /></label><p>{editingPiece === "synopsis" && !book.synopsis?.trim() && resolvedSynopsis ? (resolvedSynopsis.source === "book_idea" ? "The words above are the idea this book was built from. Edit them freely. Saving makes them your synopsis." : "The words above were filled from this book's own publishing details. Edit them freely. Saving makes them your synopsis.") : "This prints in the book as its own page, in the front matter."}</p><div><button type="button" className="finished-save-button" onClick={savePiece}><Save size={13} /> Save to the book</button><button type="button" className="finished-cancel-button" onClick={() => setEditingPiece(null)}>Cancel</button></div></div>}
    </div></div>
    <FinishedBookPreview book={book} />
    {blocked && <p className="export-error"><AlertTriangle size={16} /> The publishing checks above are not passed yet, so the publish-ready files are paused. You can still export a stamped draft at any time.</p>}
    <CoverStudio book={book} onUpdateBook={onUpdateBook} />
    <AudiobookStudio book={book} />
    <TranslationStudio book={book} onAddBook={onAddBook} />
    {error && <p className="export-error export-error-at-action" role="alert" ref={errorRef}><AlertTriangle size={16} /> {error}</p>}
    {readyFile && <div className="export-ready-bar" role="status" ref={readyRef}><Check size={18} /><div><strong>Your file is ready: {readyFile.filename}</strong><span>If it did not save on its own, tap Save the file. On an iPhone, the share button lets you choose Save to Files.</span></div><a className="export-ready-save" href={readyFile.url} download={readyFile.filename}><Download size={15} /> Save the file</a>{canShareFile(fileFromBlob(readyFile.blob, readyFile.filename)) && <button type="button" className="export-ready-share" onClick={() => void shareBlobFile(readyFile.blob, readyFile.filename)}><Upload size={15} /> Share / Save to Files</button>}</div>}
    <h3 className="export-group-title">The finished book</h3>
    {missingFrontMatter.length > 0 && <div className="finished-download-warning"><p><AlertTriangle size={15} /> {missingFrontMatter.map((piece) => piece.id === "synopsis" ? "This book has no synopsis yet, so the finished book will download without a Synopsis page." : "This book has no About the Author page yet, so the finished book will download without it.").join(" ")}</p>{onUpdateBook && <div>{missingFrontMatter.map((piece) => <button key={piece.id} type="button" className="finished-fix-button" onClick={() => { openEditor(piece.id as "synopsis" | "author_bio"); document.querySelector(".finished-check-card")?.scrollIntoView({ behavior: "smooth", block: "center" }); }}><Pencil size={12} /> Add the {piece.id === "synopsis" ? "synopsis" : "About the Author"} first</button>)}</div>}<p className="finished-download-note">You can still download now if you choose. The file will carry what the book has today.</p></div>}
    <div className="export-options"><button disabled={publishBlocked || Boolean(working)} onClick={() => download("pdf")}><span>{working === "pdf" ? <LoaderCircle className="spin" /> : <PdfFile />}</span><strong>Download the finished book (PDF)</strong><small>The proper book, ready to share or print: your cover first, then title page, copyright, synopsis, about the author, contents, parts and chapters, with page numbers from the first chapter.</small><em>{readiness.pdfReady && originality.clean ? "Download the PDF" : "Not ready"} <Download size={14} /></em></button><button disabled={publishBlocked || Boolean(working)} onClick={() => download("docx")}><span>{working === "docx" ? <LoaderCircle className="spin" /> : <DocxFile />}</span><strong>Download the finished book (DOCX)</strong><small>The same finished book as an editable Word file: cover, front matter, contents, parts and chapters. No footer page numbers yet.</small><em>{readiness.docxReady && originality.clean ? "Download the DOCX" : "Not ready"} <Download size={14} /></em></button></div>
    <h3 className="export-group-title">Draft copies</h3>
    <div className="export-options draft-options"><button disabled={Boolean(working)} onClick={() => download("pdf", true)}><span>{working === "pdf-draft" ? <LoaderCircle className="spin" /> : <PdfFile />}</span><strong>Download a draft PDF</strong><small>Draft only. Always available, and the cover page is stamped DRAFT: NOT FOR PUBLICATION.</small><em>Download the draft <Download size={14} /></em></button><button disabled={Boolean(working)} onClick={() => download("docx", true)}><span>{working === "docx-draft" ? <LoaderCircle className="spin" /> : <DocxFile />}</span><strong>Download a draft DOCX</strong><small>Draft only. Always available, and the cover page is stamped DRAFT: NOT FOR PUBLICATION.</small><em>Download the draft <Download size={14} /></em></button></div>
    <div className="publishing-assets"><div><Sparkles size={19} /><span><strong>Your cover is included</strong><small>Both files open with your cover: the one you made or uploaded, or the designed cover.</small></span><Check /></div></div>
  </section></div>;
}
