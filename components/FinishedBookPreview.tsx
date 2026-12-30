import { useMemo, useState } from "react";
import { BookOpen, ChevronDown } from "@/lib/icons";
import { assembleManuscript, type ManuscriptSection } from "@/lib/manuscript";
import type { Book } from "@/lib/types";

/* The in-app finished book preview.
 *
 * This renders the very sections assembleManuscript builds for the PDF
 * and DOCX exports, in the same order: cover, title page, copyright,
 * synopsis, about the author, table of contents, part dividers,
 * chapters and closing notes. What the author reads here is the book
 * the export carries, not a separate summary of it. */

const SECTION_LABELS: Record<ManuscriptSection["kind"], string> = {
  cover: "Cover",
  title_page: "Title page",
  copyright: "Copyright",
  synopsis: "Synopsis",
  author_bio: "About the Author",
  toc: "Table of Contents",
  part_divider: "Part divider",
  chapter: "Chapter",
  closing_notes: "Closing Notes",
};

function PreviewPage({ section }: { section: ManuscriptSection }) {
  if (section.kind === "cover") {
    return <article className="finished-page finished-page-cover">
      <small>{SECTION_LABELS[section.kind]}</small>
      <h4>{section.title}</h4>
      {section.paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
    </article>;
  }
  return <article className="finished-page">
    <small>{SECTION_LABELS[section.kind]}</small>
    <h4>{section.title}</h4>
    {section.paragraphs.map((paragraph, index) => <p key={index}>{paragraph.replace(/^#{1,6}\s+/, "")}</p>)}
  </article>;
}

export function FinishedBookPreview({ book }: { book: Book }) {
  const [open, setOpen] = useState(false);
  const manuscript = useMemo(() => assembleManuscript(book), [book]);
  return <div className="finished-preview">
    <button type="button" className="finished-preview-toggle" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
      <span><BookOpen size={17} /><span><strong>Preview the finished book</strong><small>Every page the export carries, in order: {manuscript.sections.length} sections, {manuscript.chapters.length} chapters.</small></span></span>
      <span className={open ? "finished-preview-chevron open" : "finished-preview-chevron"}><ChevronDown size={16} /></span>
    </button>
    {open && <div className="finished-preview-pages">{manuscript.sections.map((section, index) => <PreviewPage key={`${section.kind}-${index}`} section={section} />)}</div>}
  </div>;
}
