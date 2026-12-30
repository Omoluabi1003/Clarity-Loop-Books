"use client";

import { ArrowLeft, Check, FileText, Headphones, ImageIcon, PenLine, ShieldCheck, Trash2, Upload } from "@/lib/icons";
import { BrandMark } from "@/components/BrandMark";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  WELL_ATTESTATION_TEXT,
  addWellItem,
  appendWellItemToChapter,
  attestWell,
  extractWellText,
  hasWellAttestation,
  newWellItemId,
  removeWellItem,
  renameWellItem,
  wellItemSizeLabel,
  wellItemsOf,
} from "@/lib/authors-well";
import { deleteWellMedia, loadWellMedia, saveWellMedia } from "@/lib/well-media";
import type { Book, WellItem } from "@/lib/types";

const TYPE_LABELS: Record<WellItem["type"], string> = {
  note: "Note",
  upload: "Uploaded file",
  voice: "Voice note",
  page_photo: "Photo of a page",
};

function TypeIcon({ type }: { type: WellItem["type"] }) {
  if (type === "note") return <PenLine size={17} />;
  if (type === "upload") return <FileText size={17} />;
  if (type === "voice") return <Headphones size={17} />;
  return <ImageIcon size={17} />;
}

/**
 * The Author's Well: one book's gathering place for the author's own
 * material. Notes and readable uploads carry their words with the book;
 * voice notes and page photos are kept as sound and pictures on this
 * device. The first add asks for one plain promise: the material is
 * the author's, or they have the right to use it.
 */
export function AuthorsWell({ book, onBack, onChange }: { book: Book; onBack: () => void; onChange: (book: Book) => void }) {
  const items = wellItemsOf(book);
  const attested = hasWellAttestation(book);
  const [agreed, setAgreed] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteText, setNoteText] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [openItemId, setOpenItemId] = useState<string | null>(null);
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [chapterPick, setChapterPick] = useState<Record<string, string>>({});
  // Browser-only fact, read the React way: false on the server, the
  // device's real answer on the client.
  const voiceSupported = useSyncExternalStore(
    () => () => {},
    () => Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== "undefined",
    () => false,
  );
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const mediaUrlSet = useRef<Set<string>>(new Set());
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordTimer = useRef<number | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => {
    if (recordTimer.current) window.clearInterval(recordTimer.current);
    mediaUrlSet.current.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const fail = (reason: unknown) => setError(reason instanceof Error ? reason.message : "Something went wrong. Your Well is unchanged.");
  const say = (message: string) => { setNotice(message); setError(""); };

  const agree = () => {
    if (!agreed) return;
    onChange(attestWell(book));
    say("Thank you. Your Well is open.");
  };

  const addNote = () => {
    const text = noteText.trim();
    if (!text) { setError("Write or paste your note first."); return; }
    const now = new Date();
    const item: WellItem = {
      id: newWellItemId(now.getTime()),
      type: "note",
      title: noteTitle.trim() || `Note, ${now.toLocaleDateString([], { month: "short", day: "numeric" })}`,
      createdAt: now.toISOString(),
      text,
      size: text.length,
    };
    try {
      onChange(addWellItem(book, item));
      setNoteTitle(""); setNoteText("");
      say("Note added to your Well.");
    } catch (reason) { fail(reason); }
  };

  const onUploadFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await extractWellText(file.name, await file.arrayBuffer());
      const now = new Date();
      const item: WellItem = {
        id: newWellItemId(now.getTime()),
        type: "upload",
        title: file.name.replace(/\.[^.]+$/, "") || file.name,
        createdAt: now.toISOString(),
        text,
        fileName: file.name,
        size: text.length,
      };
      onChange(addWellItem(book, item));
      say(`The words from ${file.name} are in your Well.`);
    } catch (reason) { fail(reason); }
  };

  const onPhotoFile = async (file: File | undefined) => {
    if (!file) return;
    const now = new Date();
    const item: WellItem = {
      id: newWellItemId(now.getTime()),
      type: "page_photo",
      title: `Page photo, ${now.toLocaleDateString([], { month: "short", day: "numeric" })}`,
      createdAt: now.toISOString(),
      fileName: file.name,
      mediaType: file.type,
      size: file.size,
    };
    const kept = await saveWellMedia(item.id, file);
    if (!kept) { setError("That photo could not be kept on this device."); return; }
    try {
      onChange(addWellItem(book, item));
      say("Page photo kept in your Well.");
    } catch (reason) { void deleteWellMedia(item.id); fail(reason); }
  };

  const stopRecording = () => {
    recorderRef.current?.stop();
  };

  const startRecording = async () => {
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunksRef.current.push(event.data); };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        if (recordTimer.current) { window.clearInterval(recordTimer.current); recordTimer.current = null; }
        setRecording(false);
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        void keepVoiceNote(blob);
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordingSeconds(0);
      recordTimer.current = window.setInterval(() => setRecordingSeconds((seconds) => seconds + 1), 1000);
    } catch {
      setError("The microphone could not be opened on this device.");
    }
  };

  const keepVoiceNote = async (blob: Blob) => {
    const now = new Date();
    const item: WellItem = {
      id: newWellItemId(now.getTime()),
      type: "voice",
      title: `Voice note, ${now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
      createdAt: now.toISOString(),
      mediaType: blob.type,
      size: blob.size,
    };
    const kept = await saveWellMedia(item.id, blob);
    if (!kept) { setError("That recording could not be kept on this device."); return; }
    try {
      onChange(addWellItem(book, item));
      say("Voice note kept in your Well.");
    } catch (reason) { void deleteWellMedia(item.id); fail(reason); }
  };

  const toggleOpen = async (item: WellItem) => {
    if (openItemId === item.id) { setOpenItemId(null); return; }
    setOpenItemId(item.id);
    if ((item.type === "voice" || item.type === "page_photo") && !mediaUrls[item.id]) {
      const blob = await loadWellMedia(item.id);
      if (blob) {
        const url = URL.createObjectURL(blob);
        mediaUrlSet.current.add(url);
        setMediaUrls((current) => ({ ...current, [item.id]: url }));
      }
    }
  };

  const appendToChapter = (item: WellItem) => {
    const chapterId = chapterPick[item.id] || book.chapters[0]?.id;
    if (!chapterId) { setError("This book has no chapters yet."); return; }
    try {
      const next = appendWellItemToChapter(book, item.id, chapterId);
      const chapter = next.chapters.find((candidate) => candidate.id === chapterId);
      onChange(next);
      say(`Added to the end of Chapter ${chapter?.chapterNumber ?? ""}: ${chapter?.title ?? ""}.`);
    } catch (reason) { fail(reason); }
  };

  const deleteItem = (item: WellItem) => {
    onChange(removeWellItem(book, item.id));
    if (item.type === "voice" || item.type === "page_photo") void deleteWellMedia(item.id);
    if (openItemId === item.id) setOpenItemId(null);
    setConfirmDeleteId(null);
    say("Removed from your Well.");
  };

  const saveRename = (item: WellItem) => {
    onChange(renameWellItem(book, item.id, renameDraft));
    setRenamingId(null);
  };

  return <div className="studio-page well-page">
    <header className="studio-header">
      <button className="brand" onClick={onBack}><BrandMark /><span><strong>Clarity Loop</strong><small>AI BOOK STUDIO</small></span></button>
      <div className="studio-title"><span>Author&rsquo;s Well</span><strong>{book.title}</strong></div>
      <div className="studio-actions"><button className="secondary-button" onClick={onBack}><ArrowLeft size={15} /> Back to book</button></div>
    </header>
    <main className="well-shell">
      <button className="back-link" onClick={onBack}><ArrowLeft size={15} /> Author Workspace</button>
      <section className="well-hero">
        <p className="eyebrow"><ShieldCheck size={14} /> YOUR OWN MATERIAL</p>
        <h1>The Author&rsquo;s Well</h1>
        <p>Gather what your book is made of: your notes, your files, your voice, photos of your pages. Everything here stays yours, and nothing reaches a chapter until you put it there.</p>
        <p className="well-storage-note">Your material is kept on this device with your book. It is not backed up to a server yet.</p>
        {attested && <p className="well-attested"><Check size={14} /> You confirmed on {new Date(book.wellAttestation!.agreedAt).toLocaleDateString([], { year: "numeric", month: "long", day: "numeric" })} that the material in this Well is yours, or you have the right to use it.</p>}
      </section>

      {notice && <p className="well-notice" role="status">{notice}</p>}
      {error && <p className="well-error" role="alert">{error}</p>}

      {!attested ? <section className="well-card well-attest">
        <h2>One promise before you start</h2>
        <p>The Well holds your own material, and your book will be built from it. Please confirm it is yours to use.</p>
        <label className="well-check">
          <input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />
          <span>{WELL_ATTESTATION_TEXT}</span>
        </label>
        <button className="primary-button" disabled={!agreed} onClick={agree}>Open my Well</button>
      </section> : <>
        <section className="well-card">
          <h2><PenLine size={17} /> Add a note</h2>
          <label className="well-field"><span>Title</span><input value={noteTitle} onChange={(event) => setNoteTitle(event.target.value)} placeholder="A name for this note" /></label>
          <label className="well-field"><span>Your words</span><textarea rows={5} value={noteText} onChange={(event) => setNoteText(event.target.value)} placeholder="Type or paste your note here" /></label>
          <button className="primary-button" onClick={addNote}>Add note</button>
        </section>

        <section className="well-card">
          <h2><Upload size={17} /> Bring in what you already have</h2>
          <div className="well-add-row">
            <div>
              <strong>Upload a file</strong>
              <p>The Well reads the words out of .txt, .md and .docx files and keeps them with your book.</p>
              <button className="secondary-button" onClick={() => uploadRef.current?.click()}>Choose a file</button>
              <input ref={uploadRef} type="file" accept=".txt,.md,.docx" className="well-hidden-input" aria-label="Upload a text file" onChange={(event) => { void onUploadFile(event.target.files?.[0]); event.target.value = ""; }} />
            </div>
            <div>
              <strong>Photo of a page</strong>
              <p>A photo of a handwritten or printed page, kept as a photo with your book. Clarity Loop does not read the words from photos yet; the photo itself is what is kept.</p>
              <button className="secondary-button" onClick={() => photoRef.current?.click()}>Add a page photo</button>
              <input ref={photoRef} type="file" accept="image/*" className="well-hidden-input" aria-label="Add a photo of a page" onChange={(event) => { void onPhotoFile(event.target.files?.[0]); event.target.value = ""; }} />
            </div>
            <div>
              <strong>Voice note</strong>
              {voiceSupported ? <>
                <p>Speak your thoughts and keep the recording with your book, to play back while you write.</p>
                {recording
                  ? <button className="primary-button" onClick={stopRecording}>Stop recording ({recordingSeconds}s)</button>
                  : <button className="secondary-button" onClick={() => void startRecording()}>Record a voice note</button>}
              </> : <p>Voice recording is not available on this device or browser.</p>}
            </div>
          </div>
        </section>

        <section className="well-list-section">
          <h2>What is in your Well</h2>
          {!items.length && <div className="well-card well-empty">
            <p>Nothing yet. Add your first note, file, recording or page photo above, and it will wait for you here.</p>
          </div>}
          <div className="well-list">
            {items.map((item) => <article className="well-card well-item" key={item.id}>
              <header>
                <span className="well-item-type"><TypeIcon type={item.type} /> {TYPE_LABELS[item.type]}</span>
                <span className="well-item-meta">{new Date(item.createdAt).toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" })} · {wellItemSizeLabel(item)}</span>
              </header>
              {renamingId === item.id
                ? <div className="well-rename"><input value={renameDraft} onChange={(event) => setRenameDraft(event.target.value)} aria-label="New title" /><button className="secondary-button" onClick={() => saveRename(item)}>Save name</button><button className="secondary-button" onClick={() => setRenamingId(null)}>Cancel</button></div>
                : <h3>{item.title}</h3>}
              {item.fileName && <p className="well-item-file">From {item.fileName}</p>}
              {item.type === "page_photo" && <p className="well-item-note">A photo of a page, kept as a photo. The words in it are not read by the studio.</p>}
              <div className="well-item-actions">
                <button className="secondary-button" onClick={() => void toggleOpen(item)}>{openItemId === item.id ? "Close" : item.type === "voice" ? "Listen" : item.type === "page_photo" ? "Look" : "Read"}</button>
                {renamingId !== item.id && <button className="secondary-button" onClick={() => { setRenamingId(item.id); setRenameDraft(item.title); }}>Rename</button>}
                {confirmDeleteId === item.id
                  ? <button className="well-delete-confirm" onClick={() => deleteItem(item)}><Trash2 size={14} /> Tap again to delete for good</button>
                  : <button className="secondary-button" onClick={() => setConfirmDeleteId(item.id)}><Trash2 size={14} /> Delete</button>}
              </div>
              {openItemId === item.id && <div className="well-item-body">
                {item.text !== undefined && <pre>{item.text}</pre>}
                {item.type === "voice" && (mediaUrls[item.id]
                  ? <audio controls src={mediaUrls[item.id]} />
                  : <p>This recording could not be found on this device.</p>)}
                {item.type === "page_photo" && (mediaUrls[item.id]
                  ? <img src={mediaUrls[item.id]} alt={`Photo of a page: ${item.title}`} />
                  : <p>This photo could not be found on this device.</p>)}
              </div>}
              {item.text !== undefined && <div className="well-append">
                <label><span>Use in a chapter</span>
                  <select value={chapterPick[item.id] || book.chapters[0]?.id || ""} onChange={(event) => setChapterPick((current) => ({ ...current, [item.id]: event.target.value }))} aria-label={`Chapter for ${item.title}`}>
                    {book.chapters.map((chapter) => <option key={chapter.id} value={chapter.id}>Chapter {chapter.chapterNumber}: {chapter.title}</option>)}
                  </select>
                </label>
                <button className="primary-button" onClick={() => appendToChapter(item)}>Add to the end of this chapter</button>
              </div>}
            </article>)}
          </div>
        </section>
      </>}
    </main>
  </div>;
}
