import { countWords } from "./book-budget";
import { assembleManuscript, contentParagraphs } from "./manuscript";
import type { Book, Chapter, ChapterStatus } from "./types";

/* Studio v2 shared logic: AI actions and cards, chapter lenses (tree groups,
   board, outline), live preview data, plain-language quality explanations,
   and the command palette registry. Pure functions only, so the studio UI
   stays thin and every mapping is unit tested. */

export type AiActionId = "write" | "rewrite" | "expand" | "shorten" | "remove_repetition" | "expand_cases" | "regenerate_clean";

export interface AiActionDefinition {
  action: AiActionId;
  label: string;
  description: string;
  /** True when the action only makes sense once the chapter has text. */
  needsContent: boolean;
}

export const AI_ACTIONS: AiActionDefinition[] = [
  { action: "write", label: "Write chapter", description: "Draft the full chapter from the blueprint and Book DNA.", needsContent: false },
  { action: "rewrite", label: "Rewrite chapter", description: "Write a fresh version of this chapter.", needsContent: true },
  { action: "expand", label: "Expand chapter", description: "Grow the current draft toward its target length.", needsContent: true },
  { action: "expand_cases", label: "Expand with case studies", description: "Add concrete examples and case material.", needsContent: false },
  { action: "regenerate_clean", label: "Regenerate clean", description: "Rebuild the chapter without repeated or padded passages.", needsContent: false },
  { action: "shorten", label: "Shorten chapter", description: "Trim the draft to about two thirds of its length.", needsContent: true },
  { action: "remove_repetition", label: "Remove repetition", description: "Cut repeated paragraphs and leaked working notes.", needsContent: true },
];

export function aiActionLabel(action: AiActionId): string {
  return AI_ACTIONS.find((item) => item.action === action)?.label || "AI draft";
}

/** Shape of the JSON returned by POST /api/chapter. */
export interface ChapterApiResult {
  manuscriptContent: string;
  content: string;
  generationContext?: Chapter["generationContext"];
  actualWordCount: number;
  estimatedPages: number;
  qualityFlags: string[];
  qualityScore: number;
  qualityStatus?: Chapter["qualityStatus"];
  leakageDetected?: boolean;
  duplicateDetected?: boolean;
  status: ChapterStatus;
  source: "gemini" | "studio-sample";
  model?: string;
  brainRevised?: boolean;
}

export interface AiCard {
  id: string;
  chapterId: string;
  action: AiActionId;
  actionLabel: string;
  source: "gemini" | "studio-sample";
  model?: string;
  revised: boolean;
  content: string;
  generationContext?: Chapter["generationContext"];
  wordsBefore: number;
  wordsAfter: number;
  estimatedPages: number;
  qualityScore: number;
  qualityStatus?: Chapter["qualityStatus"];
  qualityFlags: string[];
  status: ChapterStatus;
  leakageDetected: boolean;
  duplicateDetected: boolean;
  createdAt: string;
}

export function buildAiCard(chapter: Chapter, action: AiActionId, result: ChapterApiResult, id: string, now = new Date().toISOString()): AiCard {
  return {
    id,
    chapterId: chapter.id,
    action,
    actionLabel: aiActionLabel(action),
    source: result.source === "gemini" ? "gemini" : "studio-sample",
    ...(result.model ? { model: result.model } : {}),
    revised: Boolean(result.brainRevised),
    content: result.manuscriptContent ?? result.content ?? "",
    ...(result.generationContext ? { generationContext: result.generationContext } : {}),
    wordsBefore: countWords(chapter.content),
    wordsAfter: result.actualWordCount ?? countWords(result.manuscriptContent ?? result.content ?? ""),
    estimatedPages: result.estimatedPages ?? 0,
    qualityScore: result.qualityScore ?? 0,
    ...(result.qualityStatus ? { qualityStatus: result.qualityStatus } : {}),
    qualityFlags: result.qualityFlags || [],
    status: result.status,
    leakageDetected: Boolean(result.leakageDetected),
    duplicateDetected: Boolean(result.duplicateDetected),
    createdAt: now,
  };
}

/** The patch an Insert applies to the chapter, through the normal save flow. */
export function aiCardPatch(card: AiCard): Partial<Chapter> {
  return {
    content: card.content,
    generationContext: card.generationContext,
    actualWordCount: card.wordsAfter,
    estimatedPages: card.estimatedPages,
    status: card.status,
    qualityFlags: card.qualityFlags,
    qualityScore: card.qualityScore,
    qualityStatus: card.qualityStatus,
    leakageDetected: card.leakageDetected,
    duplicateDetected: card.duplicateDetected,
  };
}

export function aiSourceLabel(card: Pick<AiCard, "source" | "model">, bookLanguage?: string): string {
  if (card.source === "gemini") return card.model ? `Gemini · ${card.model}` : "Gemini";
  // The deterministic fallback only writes English. In a book set to
  // another language the card must say so, or the sample passes itself
  // off as a draft in the author's language.
  return bookLanguage && bookLanguage !== "en" ? "Studio sample, in English" : "Studio sample";
}

/** Short plain-text preview of generated content for an AI card. */
export function aiCardPreview(content: string, maxLength = 300): string {
  const text = contentParagraphs(content).map((paragraph) => paragraph.replace(/^#{1,6}\s+/, "")).join(" ").replace(/\s+/g, " ").trim();
  return text.length > maxLength ? `${text.slice(0, maxLength).trimEnd()}...` : text;
}

/** The full text of a generated draft, paragraph by paragraph, with no
    truncation. Suggestion cards render this so the author can read the
    whole draft before pressing Insert or Discard. */
export function aiCardParagraphs(content: string): string[] {
  return contentParagraphs(content)
    .map((paragraph) => paragraph.replace(/^#{1,6}\s+/, "").replace(/\s*\n\s*/g, " ").trim())
    .filter(Boolean);
}

/* ------------------------------------------------------------------ */
/* Plain-language quality explanations (Checks tab and AI cards).      */
/* ------------------------------------------------------------------ */

const FLAG_EXPLANATIONS: Record<string, string> = {
  empty_section: "This chapter has no text yet.",
  prompt_leakage: "Working instructions meant for the AI appear in the text. Readers would see them, so they need to come out.",
  scaffold_leakage: "Planning notes, such as Book DNA or audience labels, appear in the text instead of finished prose.",
  padding_filler: "Some passages read as filler written to reach a length rather than to say something.",
  repeated_phrase: "The same stock phrase appears too many times in this chapter.",
  repeated_sentence_template: "Many sentences follow the same pattern, which makes the chapter feel mechanical.",
  numbered_placeholder_sequence: "Numbered placeholder passages, such as 'Practice 3', were left in the text.",
  duplicate_paragraph: "A paragraph is repeated in this book, word for word or nearly so.",
  duplicate_opening: "This chapter opens the same way as another chapter in the book.",
  underdeveloped: "The chapter is shorter than its target. It needs more substance before it is ready.",
  broken_markdown: "A heading is missing the space after its marks, so it will not format as a heading.",
  orphan_heading: "A heading has no text under it before the next heading begins.",
};

export function explainQualityFlag(flag: string): string {
  return FLAG_EXPLANATIONS[flag] || `The checker flagged this chapter for ${flag.replaceAll("_", " ")}.`;
}

export function qualityStatusLabel(status?: string): string {
  switch (status) {
    case "ready": return "Ready";
    case "clean": return "Clean";
    case "needs_review": return "Needs a review";
    case "underdeveloped": return "Under target length";
    case "prompt_leak_detected": return "Working notes leaked into the text";
    case "duplicate_content_detected": return "Repeated content found";
    case "failed_quality_review": return "Did not pass the quality check";
    default: return "Checked";
  }
}

export function chapterStatusLabel(status: ChapterStatus): string {
  switch (status) {
    case "pending": return "Not started";
    case "drafted": return "Drafted";
    case "expanded": return "Expanded";
    case "reviewed": return "Reviewed";
    case "edited": return "Edited";
    case "needs_review": return "Needs review";
    case "underdeveloped": return "Under target";
    case "locked": return "Locked";
    case "failed_quality_review": return "Quality check failed";
    default: return "In progress";
  }
}

/* ------------------------------------------------------------------ */
/* Chapter lenses: tree groups, board cards, outline rows.             */
/* ------------------------------------------------------------------ */

export interface ChapterPartGroup {
  partTitle: string | null;
  chapters: Chapter[];
}

export function sortedChapters(book: Book): Chapter[] {
  return [...book.chapters].sort((a, b) => a.chapterNumber - b.chapterNumber || a.id.localeCompare(b.id));
}

export function groupChaptersByPart(chapters: Chapter[]): ChapterPartGroup[] {
  const groups: ChapterPartGroup[] = [];
  for (const chapter of [...chapters].sort((a, b) => a.chapterNumber - b.chapterNumber || a.id.localeCompare(b.id))) {
    const partTitle = chapter.partTitle || null;
    const last = groups[groups.length - 1];
    if (last && last.partTitle === partTitle) last.chapters.push(chapter);
    else groups.push({ partTitle, chapters: [chapter] });
  }
  return groups;
}

export interface BoardCard {
  id: string;
  chapterNumber: number;
  title: string;
  promise: string;
  words: number;
  targetWords: number;
  status: ChapterStatus;
  statusLabel: string;
  qualityScore: number | null;
  locked: boolean;
}

export function buildBoardCards(chapters: Chapter[]): BoardCard[] {
  return [...chapters].sort((a, b) => a.chapterNumber - b.chapterNumber || a.id.localeCompare(b.id)).map((chapter) => ({
    id: chapter.id,
    chapterNumber: chapter.chapterNumber,
    title: chapter.selectedTitle || chapter.title,
    promise: chapter.chapterPromise || chapter.summary || "",
    words: countWords(chapter.content) || chapter.actualWordCount || 0,
    targetWords: chapter.targetWordCount,
    status: chapter.status,
    statusLabel: chapterStatusLabel(chapter.status),
    qualityScore: typeof chapter.qualityScore === "number" && chapter.content.trim() ? chapter.qualityScore : null,
    locked: chapter.locked,
  }));
}

export interface OutlineRow {
  id: string;
  chapterNumber: number;
  title: string;
  thesis: string;
  readerTakeaway: string;
  words: number;
  targetWords: number;
  status: ChapterStatus;
  statusLabel: string;
}

export function buildOutlineRows(chapters: Chapter[]): OutlineRow[] {
  return [...chapters].sort((a, b) => a.chapterNumber - b.chapterNumber || a.id.localeCompare(b.id)).map((chapter) => ({
    id: chapter.id,
    chapterNumber: chapter.chapterNumber,
    title: chapter.selectedTitle || chapter.title,
    thesis: chapter.thesis || chapter.summary || "",
    readerTakeaway: chapter.readerTakeaway || chapter.chapterPromise || "",
    words: countWords(chapter.content) || chapter.actualWordCount || 0,
    targetWords: chapter.targetWordCount,
    status: chapter.status,
    statusLabel: chapterStatusLabel(chapter.status),
  }));
}

/* ------------------------------------------------------------------ */
/* Live book preview of the current chapter (Preview tab).             */
/* ------------------------------------------------------------------ */

export interface ChapterPreview {
  chapterNumber: number;
  title: string;
  partTitle: string | null;
  paragraphs: string[];
  isEmpty: boolean;
}

export function buildChapterPreview(book: Book, chapter: Chapter): ChapterPreview {
  const manuscript = assembleManuscript(book);
  const section = manuscript.sections.find((item) => item.kind === "chapter" && item.chapter?.id === chapter.id);
  const paragraphs = section ? section.paragraphs.filter((paragraph) => !paragraph.startsWith("#")) : contentParagraphs(chapter.content).filter((paragraph) => !paragraph.startsWith("#"));
  return {
    chapterNumber: chapter.chapterNumber,
    title: chapter.selectedTitle || chapter.title,
    partTitle: chapter.partTitle || null,
    paragraphs,
    isEmpty: paragraphs.length === 0,
  };
}

/* ------------------------------------------------------------------ */
/* Command palette registry and fuzzy filter.                          */
/* ------------------------------------------------------------------ */

export type PaletteActionKind = "navigate" | "chapter" | "ai" | "export" | "focus" | "new-book" | "blueprint";

export interface PaletteAction {
  id: string;
  kind: PaletteActionKind;
  label: string;
  hint: string;
  keywords: string;
  target?: string;
  chapterId?: string;
  aiAction?: AiActionId;
  format?: "pdf" | "docx";
}

export function buildPaletteActions(book: Book): PaletteAction[] {
  const actions: PaletteAction[] = [
    { id: "nav-workspace", kind: "navigate", label: "Go to Workspace", hint: "Navigate", keywords: "home workspace books list", target: "workspace" },
    { id: "nav-books", kind: "navigate", label: "Go to My Books", hint: "Navigate", keywords: "my books library shelf", target: "books" },
    { id: "nav-market", kind: "navigate", label: "Go to Market Intelligence", hint: "Navigate", keywords: "market intelligence sales leaderboard", target: "market" },
    { id: "nav-publishing", kind: "navigate", label: "Go to Publishing Center", hint: "Navigate", keywords: "publishing author success plan launch", target: "publishing" },
    { id: "nav-blueprint", kind: "blueprint", label: "Open Book Blueprint", hint: "Navigate", keywords: "blueprint book dna table of contents plan" },
    { id: "new-book", kind: "new-book", label: "New Book", hint: "Create", keywords: "new book create start wizard" },
    { id: "focus", kind: "focus", label: "Toggle Focus Mode", hint: "View", keywords: "focus mode hide panels concentrate" },
    { id: "export-pdf", kind: "export", label: "Export PDF", hint: "Export", keywords: "export pdf download publishing", format: "pdf" },
    { id: "export-docx", kind: "export", label: "Export DOCX", hint: "Export", keywords: "export docx word download publishing", format: "docx" },
  ];
  for (const definition of AI_ACTIONS) {
    actions.push({ id: `ai-${definition.action}`, kind: "ai", label: definition.label, hint: "AI", keywords: `ai brain generate ${definition.action.replaceAll("_", " ")} ${definition.description.toLowerCase()}`, aiAction: definition.action });
  }
  for (const chapter of sortedChapters(book)) {
    const title = chapter.selectedTitle || chapter.title;
    actions.push({ id: `chapter-${chapter.id}`, kind: "chapter", label: `Open Chapter ${chapter.chapterNumber}: ${title}`, hint: "Chapter", keywords: `chapter ${chapter.chapterNumber} ${title.toLowerCase()}`, chapterId: chapter.id });
  }
  return actions;
}

function subsequenceScore(text: string, query: string): number {
  let score = 0;
  let position = 0;
  for (const character of query) {
    const found = text.indexOf(character, position);
    if (found === -1) return -1;
    score += found === position ? 2 : 1;
    position = found + 1;
  }
  return score;
}

export function filterPaletteActions(actions: PaletteAction[], query: string): PaletteAction[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return actions;
  const terms = normalized.split(/\s+/);
  return actions
    .map((action) => {
      const haystack = `${action.label} ${action.keywords}`.toLowerCase();
      let score = 0;
      for (const term of terms) {
        if (haystack.includes(term)) { score += 10; continue; }
        const fuzzy = subsequenceScore(haystack.replace(/\s+/g, ""), term);
        if (fuzzy < 0) return null;
        score += fuzzy;
      }
      if (action.label.toLowerCase().startsWith(normalized)) score += 5;
      return { action, score };
    })
    .filter((item): item is { action: PaletteAction; score: number } => item !== null)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.action);
}
