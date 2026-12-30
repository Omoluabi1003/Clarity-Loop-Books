"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { layoutCoverSubtitle, layoutCoverTitle } from "@/lib/cover-layout";
import type { Book } from "@/lib/types";

/* The interim generated cover, shared by the workspace Continue Writing
   card and the My Books grid until the Cover Studio strike lands.
   Presentational only: it reads title, author, genre and colour from
   the book and changes no data. Real book proportions (2:3), a classic
   layout (genre at the top with room to breathe, balanced title lines,
   the subtitle in a quieter line under the title when the book has one,
   a gold rule, author at the foot), and a spine edge with shadow so it
   reads as a physical book. The title size comes from the balanced
   line layout in lib/cover-layout, converted with the cover's measured
   width (container query units proved unreliable inside these grid
   items in Chromium, resolving against a near zero width). When the
   author has an uploaded cover image, the image is the cover and no
   text is laid over it. */
export function GeneratedCover({ book, variant, className = "" }: { book: Book; variant: "card" | "continue"; className?: string }) {
  const layout = layoutCoverTitle(book.title || "Untitled");
  const subtitleLayout = layoutCoverSubtitle(book.subtitle || "");
  const cap = variant === "continue" ? 13 : 19;
  const defaultWidth = variant === "continue" ? 92 : 145;
  const ref = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState(defaultWidth);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width;
      if (next) setWidth(next);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const textWidth = Math.max(24, width - 19);
  const fontSize = Math.max(3.7, Math.min(cap, (textWidth * layout.fontSizeCqw) / 100));
  // The subtitle sits under the title in quieter type, sized from its own
  // measured layout so a long subtitle wraps instead of vanishing.
  const subtitleFontSize = Math.max(3.4, Math.min(cap * 0.55, (textWidth * subtitleLayout.fontSizeCqw) / 100));
  if (book.coverImageUrl) {
    // The image travels through a CSS variable on purpose: the flat
    // theme layer and the designed-cover gradient both set
    // background-image with !important, which would silently override a
    // plain inline background and leave the navy gradient showing. The
    // .has-image rule in globals.css resolves the variable with
    // !important, so the author's real cover is what paints.
    return <span ref={ref} data-book-content className={`book-cover generated-cover has-image variant-${variant} ${book.color} ${className}`} style={{ "--cover-image": `url("${book.coverImageUrl}")` } as CSSProperties} aria-hidden="true" />;
  }
  return (
    <span ref={ref} data-book-content className={`book-cover generated-cover variant-${variant} ${book.color} ${className}`} aria-hidden="true">
      <em className="cover-genre">{book.genre}</em>
      <strong className="cover-title" style={{ fontSize: `${fontSize.toFixed(1)}px` }}>
        {layout.lines.map((line, index) => (
          <span className="cover-title-line" key={index}>{line}</span>
        ))}
      </strong>
      {subtitleLayout.lines.length > 0 && (
        <span className="cover-subtitle" style={{ fontSize: `${subtitleFontSize.toFixed(1)}px` }}>
          {subtitleLayout.lines.map((line, index) => (
            <span className="cover-subtitle-line" key={index}>{line}</span>
          ))}
        </span>
      )}
      <span className="cover-rule" aria-hidden="true" />
      <small className="cover-author">{book.authorName}</small>
    </span>
  );
}
