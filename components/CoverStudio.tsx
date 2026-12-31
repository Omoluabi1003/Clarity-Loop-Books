"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { AlertTriangle, Check, LoaderCircle, Sparkles } from "@/lib/icons";
import { layoutCoverSubtitle, layoutCoverTitle } from "@/lib/cover-layout";
import { COVER_CANVAS, averageLuminance, chooseCoverTones, coverTextColors, type CoverTextTone, type CoverTitlePlacement } from "@/lib/cover-compose";
import { COVER_STYLES, type CoverStyle } from "@/lib/cover-styles";
import { downscaleImageFile, initialCoverArt, isDataUrl, shrinkArtworkForStorage, shrinkCoverDataUrl, type CoverArtSource } from "@/lib/cover-image";
import type { StudioSaveResult } from "@/lib/persistence";
import type { Book } from "@/lib/types";

/* Cover Studio. The author picks a style from the gallery, reads its
   recipe in plain words, describes their own scene in one sentence, and
   the server asks the image models for up to three candidate covers.
   The gallery covers carry finished generated artwork, sample
   designs with the author's own title, subtitle and name set over them,
   so what the author judges is a cover, not a sketch. The artwork never
   carries words: the studio typesets the title, subtitle and author
   over the chosen art on a canvas at ebook size, measuring the art
   where the words will sit so light art gets dark words and dark art
   gets light words. When generation cannot answer, the studio says so
   plainly, the gallery artwork can still be used as it is, and the
   upload path works end to end. Uploaded pictures are shrunk to cover
   size before they are stored (lib/cover-image.ts), and the studio
   only says a cover is set when the device save reports it landed:
   a full-size photo stored raw used to exceed the browser's storage
   limit, fail silently, and leave the cover gone after a refresh. */

function SampleCover({ style, book }: { style: CoverStyle; book: Book }) {
  // The art travels through a CSS variable, the same pattern as the
  // book covers: theme layers set background-image with !important, and
  // the .has-art rule resolves the variable with !important so the real
  // artwork is what paints.
  return (
    <span className="cover-sample has-art" style={{ "--cover-image": `url("${style.artUrl}")` } as CSSProperties} aria-hidden="true">
      <strong>{book.title || "Your Title"}</strong>
      {book.subtitle ? <span className="cover-sample-subtitle">{book.subtitle}</span> : null}
      <small>{book.authorName || "Your Name"}</small>
      <em>Sample design</em>
    </span>
  );
}

export function CoverStudio({ book, onUpdateBook }: { book: Book; onUpdateBook?: (book: Book) => StudioSaveResult | void }) {
  const [styleId, setStyleId] = useState<string>(COVER_STYLES[0].id);
  const [scene, setScene] = useState("");
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState("");
  const [candidates, setCandidates] = useState<string[]>([]);
  // A book that already has a cover opens with its artwork back in the
  // typeset panel, so a saved cover does not look wiped after a refresh
  // just because the panel started empty.
  const [art, setArt] = useState<string | null>(() => initialCoverArt(book)?.art ?? null);
  const [artSource, setArtSource] = useState<CoverArtSource | null>(() => initialCoverArt(book)?.source ?? null);
  const [placement, setPlacement] = useState<CoverTitlePlacement>("top");
  const [toneChoice, setToneChoice] = useState<"auto" | CoverTextTone>("auto");
  const [tones, setTones] = useState<{ title: CoverTextTone; author: CoverTextTone }>({ title: "light", author: "light" });
  const [saved, setSaved] = useState("");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const typesetRef = useRef<HTMLDivElement>(null);
  const scrollToTypeset = useRef(false);
  const style = COVER_STYLES.find((item) => item.id === styleId) ?? COVER_STYLES[0];

  // Choosing a gallery picture must actually choose it: the artwork is
  // loaded into the typeset flow at once (title and name set on it
  // below), and the typeset panel is scrolled into view so the author
  // sees the choice happen instead of hunting for the next step.
  const chooseGalleryArtwork = (item: CoverStyle) => {
    setArt(item.artUrl); setArtSource("gallery"); setCandidates([]); setNotice(""); setSaved("");
    scrollToTypeset.current = true;
  };

  useEffect(() => {
    if (art && scrollToTypeset.current) {
      scrollToTypeset.current = false;
      typesetRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    }
  }, [art]);

  const drawCover = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !art) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const { width, height } = COVER_CANVAS;
    const image = new Image();
    image.onload = () => {
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const drawnWidth = image.naturalWidth * scale;
      const drawnHeight = image.naturalHeight * scale;
      context.drawImage(image, (width - drawnWidth) / 2, (height - drawnHeight) / 2, drawnWidth, drawnHeight);
      // Measure the art where the words will sit, then choose word colours.
      const zone = (top: number, zoneHeight: number) => {
        try {
          return averageLuminance(context.getImageData(0, Math.round(top), width, Math.round(zoneHeight)).data);
        } catch {
          return 0;
        }
      };
      const titleZone = placement === "top" ? zone(0, height * 0.36) : zone(height * 0.6, height * 0.4);
      const authorZone = placement === "top" ? zone(height * 0.84, height * 0.16) : zone(0, height * 0.16);
      const measured = chooseCoverTones({ titleZoneLuminance: titleZone, authorZoneLuminance: authorZone });
      const finalTones = toneChoice === "auto" ? measured : { title: toneChoice, author: toneChoice };
      setTones((previous) => (previous.title === finalTones.title && previous.author === finalTones.author ? previous : finalTones));
      const titleColors = coverTextColors(finalTones.title);
      const authorColors = coverTextColors(finalTones.author);
      try { (context as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = "6px"; } catch { /* older canvas: spacing is a nicety */ }
      context.textAlign = "center";
      const side = 120;
      const layout = layoutCoverTitle(book.title || "Untitled");
      const titleSize = Math.max(64, Math.min(196, (layout.fontSizeCqw / 100) * width));
      const lineHeight = titleSize * 1.1;
      // The subtitle gets the same measured treatment as the title:
      // balanced wrapped lines at a quieter size, never one squeezed
      // line and never dropped.
      const subtitleLayout = layoutCoverSubtitle(book.subtitle || "");
      const subtitleSize = Math.max(38, Math.min(118, (subtitleLayout.fontSizeCqw / 100) * width));
      const subtitleLineHeight = subtitleSize * 1.28;
      const subtitleBlock = subtitleLayout.lines.length ? subtitleSize * 0.85 + subtitleLayout.lines.length * subtitleLineHeight : 0;
      const titleBlockHeight = layout.lines.length * lineHeight + subtitleBlock + 120;
      let cursorY = placement === "top" ? 150 : height - 190 - titleBlockHeight;
      // Genre line at the title end.
      context.fillStyle = titleColors.genre;
      context.font = "600 40px Georgia, serif";
      context.fillText((book.genre || "A Clarity Loop Book").toUpperCase(), width / 2, cursorY, width - side * 2);
      cursorY += 96;
      context.fillStyle = titleColors.title;
      context.font = `700 ${titleSize}px Georgia, serif`;
      for (const line of layout.lines) {
        cursorY += lineHeight;
        context.fillText(line.toUpperCase(), width / 2, cursorY - lineHeight * 0.22, width - side * 2);
      }
      if (subtitleLayout.lines.length) {
        context.fillStyle = titleColors.subtitle;
        context.font = `italic 500 ${subtitleSize}px Georgia, serif`;
        cursorY += subtitleSize * 0.85;
        for (const line of subtitleLayout.lines) {
          cursorY += subtitleLineHeight;
          context.fillText(line, width / 2, cursorY - subtitleLineHeight * 0.26, width - side * 2);
        }
      }
      // Gold rule and author at the opposite end.
      const ruleY = placement === "top" ? height - 268 : 268;
      context.fillStyle = authorColors.rule;
      context.fillRect(width / 2 - 90, ruleY, 180, 5);
      context.fillStyle = authorColors.author;
      context.font = "600 54px Georgia, serif";
      const authorY = placement === "top" ? height - 168 : 168;
      context.fillText((book.authorName || "").toUpperCase(), width / 2, authorY, width - side * 2);
    };
    image.src = art;
  }, [art, book.authorName, book.genre, book.subtitle, book.title, placement, toneChoice]);

  useEffect(() => { drawCover(); }, [drawCover]);

  const generate = async () => {
    if (generating) return;
    setGenerating(true); setNotice(""); setSaved(""); setCandidates([]);
    try {
      const response = await fetch("/api/cover-art", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ styleId, scene }) });
      const detail = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(detail.error || "Cover art could not be generated. You can upload your own artwork instead.");
      setCandidates(Array.isArray(detail.candidates) ? detail.candidates : []);
      if (!detail.candidates?.length) setNotice("The art service answered without a picture. Try again, or upload your own artwork below.");
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : "Cover art could not be generated. You can upload your own artwork instead.");
    } finally {
      setGenerating(false);
    }
  };

  // An uploaded picture is shrunk to cover size and re-encoded as
  // JPEG the moment it arrives (see lib/cover-image.ts). A full-size
  // phone photo stored raw is several megabytes of base64 text, which
  // is what used to blow the device storage limit and make the cover
  // vanish on the next refresh.
  const onUpload = async (file: File | undefined) => {
    if (!file) return;
    try {
      const dataUrl = await downscaleImageFile(file);
      setArt(dataUrl); setArtSource("upload"); setCandidates([]); setNotice(""); setSaved("");
      scrollToTypeset.current = true;
    } catch {
      setNotice("That picture could not be read. Try a different picture.");
    }
  };

  // The one road a cover takes onto the book. The success words are
  // only spoken when the save result says the cover truly landed on
  // this device; a failed save (full storage) gets a plain failure
  // message instead, never "your cover is set".
  const applyCoverUpdate = (next: Book, successMessage: string): boolean => {
    if (!onUpdateBook) return false;
    const result = onUpdateBook(next);
    if (result && !result.ok) {
      setSaved("");
      setNotice(result.reason === "quota"
        ? "Your cover could not be saved on this device because its storage is full. It is not saved yet. Free up space on this device, then tap Use this cover again."
        : "Your cover could not be saved on this device. It is not saved yet. Try again in a moment.");
      return false;
    }
    setNotice("");
    setSaved(successMessage);
    return true;
  };

  const saveComposedCover = async () => {
    const canvas = canvasRef.current;
    if (!canvas || !art || !onUpdateBook) return;
    const composed = canvas.toDataURL("image/jpeg", 0.85);
    // The finished cover is the largest single field in the book, and
    // it used to be stored at full canvas size with no discipline at
    // all, beside a second copy of the artwork: together they could
    // push the library save past a phone's storage limit, and the
    // cover was gone on the next refresh. The finished cover now goes
    // through the same shrink as an upload before it is stored, and
    // the artwork kept beside it (so the words can be set again) is
    // stored at the tighter artwork size. Gallery artwork is a served
    // path and costs almost nothing to store, so it is kept as it is.
    // If the shrink itself cannot run, the unshrunk cover is stored
    // rather than no cover at all, and the save result still decides
    // what the author is told.
    const storedCover = await shrinkCoverDataUrl(composed).catch(() => composed);
    const storedArt = isDataUrl(art) ? await shrinkArtworkForStorage(art) : art;
    applyCoverUpdate({ ...book, coverImageUrl: storedCover, coverArtUrl: storedArt, useDesignedCover: false },
      "Your cover is set. It now shows on your book everywhere, and every export opens with it.");
  };

  const saveArtworkAsCover = async () => {
    if (!art || !onUpdateBook) return;
    const storedArt = isDataUrl(art) ? await shrinkCoverDataUrl(art) : art;
    applyCoverUpdate({ ...book, coverImageUrl: storedArt, coverArtUrl: undefined, useDesignedCover: false },
      "Your picture is the cover now, with no words added. Every export opens with it.");
  };

  const removeCover = () => {
    if (!onUpdateBook) return;
    const removed = applyCoverUpdate({ ...book, coverImageUrl: undefined, coverArtUrl: undefined, useDesignedCover: true },
      "Cover removed. Exports will open with the designed cover again.");
    if (removed) { setArt(null); setArtSource(null); setCandidates([]); }
  };

  return (
    <div className="cover-studio-card cover-studio-live">
      <div className="cover-studio-head">
        <div>
          <p className="eyebrow">COVER STUDIO</p>
          <h3>Make the cover of your book</h3>
          <p>Pick a style, describe your scene in one sentence, choose the artwork. Your title, subtitle and name are set in clean type.</p>
        </div>
        {book.coverImageUrl && (
          <div className="cover-studio-current">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={book.coverImageUrl} alt={`Current cover of ${book.title}`} />
            <p>Your cover now. Every export opens with it.</p>
            <button type="button" className="cover-text-button" onClick={removeCover} disabled={!onUpdateBook}>Remove cover</button>
          </div>
        )}
      </div>

      <div className="cover-gallery" role="listbox" aria-label="Cover styles">
        {COVER_STYLES.map((item) => (
          <button type="button" key={item.id} role="option" aria-selected={item.id === styleId} className={`cover-style${item.id === styleId ? " is-selected" : ""}`} onClick={() => { setStyleId(item.id); chooseGalleryArtwork(item); }}>
            <SampleCover style={item} book={book} />
            <strong>{item.name}</strong>
            <small className="cover-style-genre">{item.genre}</small>
            <span className="cover-recipe"><b>Scene:</b> {item.scene}. <b>Mood:</b> {item.mood}. <b>Colours:</b> {item.colours}.</span>
          </button>
        ))}
      </div>

      <p className="cover-gallery-credits">The gallery pictures are sample artwork made for Clarity Loop with an AI image tool. They are not photographs. How every picture was made is recorded in the cover credits that ship with this app.</p>

      <div className="cover-generate-row">
        <p className="cover-gallery-use">
          Tapping a gallery picture chooses it: your title and name are set on it below, then one tap on Use this cover makes it your cover. Or describe your own scene and make new artwork.
        </p>
        <button type="button" className="cover-use-gallery-btn" onClick={() => chooseGalleryArtwork(style)}>
          Use the {style.name} picture
        </button>
        <label className="cover-scene-label" htmlFor="cover-scene">Your scene, in one sentence</label>
        <textarea id="cover-scene" value={scene} onChange={(event) => setScene(event.target.value)} rows={2} maxLength={300} placeholder={`Leave blank to use the ${style.name} scene, or describe your own. For example: my grandmother's kitchen table by the window in the morning.`} />
        <div className="cover-actions">
          <button type="button" onClick={generate} disabled={generating}>{generating ? <LoaderCircle className="spin" /> : <Sparkles size={14} />} {generating ? "Making your covers..." : "Make my covers"}</button>
          <label>Upload your own artwork<input type="file" accept="image/*" onChange={(event) => { onUpload(event.target.files?.[0]); event.target.value = ""; }} /></label>
        </div>
        {notice && <p className="cover-notice" role="alert"><AlertTriangle size={14} /> {notice}</p>}
      </div>

      {candidates.length > 0 && (
        <div className="cover-candidates">
          <p><strong>Pick the one you like.</strong> Then set your title and name on it below.</p>
          <div className="cover-candidate-grid">
            {candidates.map((candidate, index) => (
              <button type="button" key={index} className={`cover-candidate${art === candidate ? " is-selected" : ""}`} onClick={() => { setArt(candidate); setArtSource("generated"); setSaved(""); }} aria-label={`Use cover option ${index + 1}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={candidate} alt={`Cover option ${index + 1} for ${book.title}`} />
              </button>
            ))}
          </div>
        </div>
      )}

      {art && (
        <div className="cover-typeset" ref={typesetRef}>
          <div className="cover-canvas-wrap">
            <canvas ref={canvasRef} width={COVER_CANVAS.width} height={COVER_CANVAS.height} aria-label={`Cover preview for ${book.title}`} />
          </div>
          <div className="cover-typeset-controls">
            <h4>Set your title and name</h4>
            <p>Words are printed by the studio, never drawn into the artwork. On this artwork they read best in {tones.title === "light" ? "light" : "dark"} type.</p>
            <label>Title position
              <select value={placement} onChange={(event) => setPlacement(event.target.value as CoverTitlePlacement)}>
                <option value="top">Title at the top</option>
                <option value="bottom">Title at the bottom</option>
              </select>
            </label>
            <label>Word colour
              <select value={toneChoice} onChange={(event) => setToneChoice(event.target.value as "auto" | CoverTextTone)}>
                <option value="auto">Chosen for me from the artwork</option>
                <option value="light">Light words</option>
                <option value="dark">Dark words</option>
              </select>
            </label>
            <div className="cover-actions">
              <button type="button" onClick={saveComposedCover} disabled={!onUpdateBook}><Check size={14} /> Use this cover</button>
              {artSource === "upload" && <button type="button" onClick={saveArtworkAsCover} disabled={!onUpdateBook}>Use my picture as the cover, no words added</button>}
            </div>
            {saved && <p className="cover-saved" role="status"><Check size={14} /> {saved}</p>}
          </div>
        </div>
      )}
      {!art && saved && <p className="cover-saved" role="status"><Check size={14} /> {saved}</p>}
    </div>
  );
}
