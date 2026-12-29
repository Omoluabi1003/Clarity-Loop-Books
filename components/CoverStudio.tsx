"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, LoaderCircle, Sparkles } from "@/lib/icons";
import { layoutCoverTitle } from "@/lib/cover-layout";
import { COVER_CANVAS, averageLuminance, chooseCoverTones, coverTextColors, type CoverTextTone, type CoverTitlePlacement } from "@/lib/cover-compose";
import { COVER_STYLES, type CoverMotif, type CoverStyle } from "@/lib/cover-styles";
import type { Book } from "@/lib/types";

/* Cover Studio. The author picks a style from the gallery, reads its
   recipe in plain words, describes their own scene in one sentence, and
   the server asks the image models for up to three candidate covers.
   The artwork never carries words: the studio typesets the title and
   author over the chosen art on a canvas at ebook size, measuring the
   art where the words will sit so light art gets dark words and dark
   art gets light words. When generation cannot answer, the studio says
   so plainly and the upload path still works end to end. */

function Motif({ motif, color }: { motif: CoverMotif; color: string }) {
  const common = { fill: "none", stroke: color, strokeWidth: 2.4, strokeLinecap: "round" as const };
  switch (motif) {
    case "sunrise": return <svg viewBox="0 0 60 44" aria-hidden="true"><path {...common} d="M12 34a18 18 0 0 1 36 0" /><path {...common} d="M4 38h52M14 27h-6M52 27h-6M30 8V3" /></svg>;
    case "house": return <svg viewBox="0 0 60 44" aria-hidden="true"><path {...common} d="M10 24 30 8l20 16M15 21v15h30V21" /><rect x="26" y="27" width="8" height="9" fill={color} stroke="none" /></svg>;
    case "road": return <svg viewBox="0 0 60 44" aria-hidden="true"><path {...common} d="M26 40 29 14M34 40 31 14M6 14h48" /><path {...common} d="M30 34v-3M30 26v-3" /></svg>;
    case "steps": return <svg viewBox="0 0 60 44" aria-hidden="true"><path {...common} d="M8 38h12v-7h12v-7h12v-7h10" /></svg>;
    case "window": return <svg viewBox="0 0 60 44" aria-hidden="true"><path {...common} d="M22 4h16v36H22zM22 22h16M30 4v36" /><path {...common} d="M26 40 14 44M34 40l12 4" /></svg>;
    case "branch": return <svg viewBox="0 0 60 44" aria-hidden="true"><path {...common} d="M8 38C22 30 36 18 50 6" /><ellipse cx="30" cy="20" rx="6" ry="3" fill={color} transform="rotate(-38 30 20)" /><ellipse cx="40" cy="13" rx="6" ry="3" fill={color} transform="rotate(-38 40 13)" /><ellipse cx="21" cy="28" rx="6" ry="3" fill={color} transform="rotate(-38 21 28)" /></svg>;
    case "skyline": return <svg viewBox="0 0 60 44" aria-hidden="true"><path {...common} d="M6 40V20h8v20M14 40V10h10v30M24 40V16h9v24M33 40V24h8v16M41 40V14h9v26M2 40h56" /></svg>;
    case "compass": return <svg viewBox="0 0 60 44" aria-hidden="true"><circle {...common} cx="30" cy="22" r="16" /><path d="M30 12l3.5 10L30 32l-3.5-10z" fill={color} /></svg>;
    case "forest": return <svg viewBox="0 0 60 44" aria-hidden="true"><path {...common} d="M14 40V16M14 16l-6 9M14 16l6 9M46 40V16M46 16l-6 9M46 16l6 9M24 40c2-6 10-6 12 0" /></svg>;
    case "lighthouse": return <svg viewBox="0 0 60 44" aria-hidden="true"><path {...common} d="M26 40l2.5-24h3L34 40M24 16h12M28 8h4v8h-4z" /><path {...common} d="M36 11l16-4M36 13l15 5M6 40h48" /></svg>;
  }
}

function SampleCover({ style, book }: { style: CoverStyle; book: Book }) {
  return (
    <span className="cover-sample" style={{ background: `linear-gradient(168deg, ${style.sample.from}, ${style.sample.to})` }} aria-hidden="true">
      <span className="cover-sample-motif"><Motif motif={style.sample.motif} color={style.sample.accent} /></span>
      <strong>{book.title || "Your Title"}</strong>
      <small>{book.authorName || "Your Name"}</small>
      <em>Sample design</em>
    </span>
  );
}

export function CoverStudio({ book, onUpdateBook }: { book: Book; onUpdateBook?: (book: Book) => void }) {
  const [styleId, setStyleId] = useState<string>(COVER_STYLES[0].id);
  const [scene, setScene] = useState("");
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState("");
  const [candidates, setCandidates] = useState<string[]>([]);
  const [art, setArt] = useState<string | null>(null);
  const [artSource, setArtSource] = useState<"generated" | "upload" | null>(null);
  const [placement, setPlacement] = useState<CoverTitlePlacement>("top");
  const [toneChoice, setToneChoice] = useState<"auto" | CoverTextTone>("auto");
  const [tones, setTones] = useState<{ title: CoverTextTone; author: CoverTextTone }>({ title: "light", author: "light" });
  const [saved, setSaved] = useState("");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const style = COVER_STYLES.find((item) => item.id === styleId) ?? COVER_STYLES[0];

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
      const titleBlockHeight = layout.lines.length * lineHeight + (book.subtitle ? 84 : 0) + 120;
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
      if (book.subtitle) {
        cursorY += 78;
        context.fillStyle = titleColors.subtitle;
        context.font = "italic 46px Georgia, serif";
        context.fillText(book.subtitle, width / 2, cursorY, width - side * 2);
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

  const onUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setArt(reader.result); setArtSource("upload"); setCandidates([]); setNotice(""); setSaved("");
      }
    };
    reader.readAsDataURL(file);
  };

  const saveComposedCover = () => {
    const canvas = canvasRef.current;
    if (!canvas || !art || !onUpdateBook) return;
    const composed = canvas.toDataURL("image/jpeg", 0.85);
    onUpdateBook({ ...book, coverImageUrl: composed, coverArtUrl: art, useDesignedCover: false });
    setSaved("Your cover is set. It now shows on your book everywhere, and every export opens with it.");
  };

  const saveArtworkAsCover = () => {
    if (!art || !onUpdateBook) return;
    onUpdateBook({ ...book, coverImageUrl: art, coverArtUrl: undefined, useDesignedCover: false });
    setSaved("Your picture is the cover now, exactly as you uploaded it. Every export opens with it.");
  };

  const removeCover = () => {
    if (!onUpdateBook) return;
    onUpdateBook({ ...book, coverImageUrl: undefined, coverArtUrl: undefined, useDesignedCover: true });
    setArt(null); setArtSource(null); setCandidates([]);
    setSaved("Cover removed. Exports will open with the designed cover again.");
  };

  return (
    <div className="cover-studio-card cover-studio-live">
      <div className="cover-studio-head">
        <div>
          <p className="eyebrow">COVER STUDIO</p>
          <h3>Make the cover of your book</h3>
          <p>Pick a style, describe your scene in one sentence, and choose the artwork you like. The studio sets your title and name on it in clean type. The artwork itself never carries words, so nothing comes out garbled.</p>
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
          <button type="button" key={item.id} role="option" aria-selected={item.id === styleId} className={`cover-style${item.id === styleId ? " is-selected" : ""}`} onClick={() => setStyleId(item.id)}>
            <SampleCover style={item} book={book} />
            <strong>{item.name}</strong>
            <small className="cover-style-genre">{item.genre}</small>
            <span className="cover-recipe"><b>Scene:</b> {item.scene}. <b>Mood:</b> {item.mood}. <b>Colours:</b> {item.colours}.</span>
          </button>
        ))}
      </div>

      <div className="cover-generate-row">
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
        <div className="cover-typeset">
          <div className="cover-canvas-wrap">
            <canvas ref={canvasRef} width={COVER_CANVAS.width} height={COVER_CANVAS.height} aria-label={`Cover preview for ${book.title}`} />
          </div>
          <div className="cover-typeset-controls">
            <h4>Set your title and name</h4>
            <p>The words are printed by the studio, never drawn into the artwork, so they stay sharp and spelled right. On this artwork the words read best in {tones.title === "light" ? "light" : "dark"} type at the title end.</p>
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
