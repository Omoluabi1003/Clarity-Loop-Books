// Originality shield. Paul's rule: plagiarism is avoided like Ebola virus.
//
// Three defences live here:
// 1. ORIGINALITY_INSTRUCTION is added to every brain prompt, so generated
//    text is asked for as original expression only.
// 2. detectCopyrightRewriteRequest spots a user asking the studio to
//    rewrite or paraphrase an existing published passage, so the routes
//    can refuse plainly instead of quietly laundering the text.
// 3. analyzeBookOriginality checks a finished manuscript for the three
//    ways unoriginal text actually shows up in this product: passages
//    repeated across chapters, the deterministic fallback writer's
//    template fingerprints (many authors publishing near identical
//    template text is duplicate content at scale), and repetition
//    inside a single chapter.

import { normalizeForComparison, normalizeParagraphCasing } from "./quality";
import type { Book, Chapter } from "./types";

export const ORIGINALITY_INSTRUCTION = "Originality is a hard rule. Write only original expression in your own words. Never reproduce, closely paraphrase, or continue passages from existing books, articles, songs, or any other published text, whether or not you recognise the source. If the material you are given asks you to rewrite or paraphrase someone else's published text, do not do it; write original material for the book's own thesis instead.";

// ---------------------------------------------------------------------------
// Refusal detection: a rewrite verb plus a marker that the source is an
// existing text. Either half alone is ordinary author language ("rewrite
// my chapter", "lessons from the book of life") and is left alone.
// ---------------------------------------------------------------------------

const REWRITE_VERB = /\b(rewrite|re-write|paraphrase|rephrase|reword|retell|reproduce|transcribe)\b/i;
const SOURCE_MARKER = /(\bfrom\s+["'“][^"'”]{2,80}["'”]|\bof\s+["'“][^"'”]{2,80}["'”]|\bfrom the (book|novel|chapter|works?|writings?) of\b|\bthe following (passage|text|chapter|excerpt|paragraph)\b|\bcopyrighted\b|\bthis (passage|excerpt|chapter) (from|by|is by)\b)/i;

export interface RewriteRequestCheck {
  refused: boolean;
  matchedText?: string;
}

export function detectCopyrightRewriteRequest(texts: Array<string | undefined>): RewriteRequestCheck {
  for (const text of texts) {
    if (!text) continue;
    if (REWRITE_VERB.test(text) && SOURCE_MARKER.test(text)) {
      return { refused: true, matchedText: text.slice(0, 200) };
    }
  }
  return { refused: false };
}

export const REWRITE_REFUSAL_MESSAGE = "Clarity Loop writes original books only. That request asks for a rewrite of an existing published text, so it cannot be done here. Describe the idea in your own words and the studio will write an original treatment of it.";

// ---------------------------------------------------------------------------
// Template fingerprints: distinctive phrases from the deterministic
// fallback writer in lib/ai.ts (opening leads, developed paragraph
// variants, transitions, genre templates). One stray phrase proves
// nothing; a chapter built from the templates hits many of them.
// ---------------------------------------------------------------------------

export const TEMPLATE_FINGERPRINT_PHRASES = [
  "that distinction changes the next conversation",
  "the result is not certainty it is a better informed commitment",
  "this is where disciplined iteration becomes more rigorous than delay",
  "the lesson travels beyond one project because it changes how the organization learns",
  "the practical value appears when the method survives contact with real constraints",
  "becomes concrete on a tuesday morning",
  "treated as an operating capability rather than an idea to admire",
  "determines whether insight becomes useful action",
  "watch a team at the moment certainty disappears",
  "discovered the cost of misunderstanding",
  "becomes easier to evaluate when a team separates",
  "determines whether those choices will survive implementation",
  "this is not a shortcut around rigor",
  "the distinction between activity and learning matters here",
  "a capable team can hold both findings without calling the effort a failure",
  "is a governance responsibility as much as a design challenge",
  "broad encouragement is insufficient",
  "readers can apply this part of the framework by returning to",
  "prevents an attractive strategy from floating above everyday work",
  "generating options is inexpensive but selecting a responsible direction still requires context and judgment",
  "the honest beginning is not certainty but need",
  "begin with a remembered place a human relationship and the small detail that reveals why this period mattered",
  "the scene opens in motion a character wants something the setting resists",
  "define the desired result model one clear example and ask the reader to complete a bounded exercise",
  "is best understood through a specific human moment rather than a summary of accomplishments",
  "changes the situation on the page",
  "begins with honest spiritual tension illustrated through",
] as const;

export const TEMPLATE_FINGERPRINT_THRESHOLD = 3;

export function countTemplateFingerprints(content: string): { hits: number; phrases: string[] } {
  const normalized = normalizeForComparison(content);
  const phrases = TEMPLATE_FINGERPRINT_PHRASES.filter((phrase) => normalized.includes(phrase));
  return { hits: phrases.length, phrases: [...phrases] };
}

// ---------------------------------------------------------------------------
// Manuscript analysis.
// ---------------------------------------------------------------------------

export type OriginalityFindingKind = "repeated_passage" | "template_phrase" | "repeated_within_chapter";

export interface OriginalityFinding {
  kind: OriginalityFindingKind;
  excerpt: string;
  detail: string;
}

export interface ChapterOriginality {
  chapterId: string;
  chapterNumber: number;
  status: "clean" | "flagged";
  findings: OriginalityFinding[];
}

export interface BookOriginality {
  chapters: ChapterOriginality[];
  flaggedChapterNumbers: number[];
  clean: boolean;
}

const NGRAM_WORDS = 10;
const EXCERPT_WORDS = 14;

function chapterWords(content: string): string[] {
  const normalized = normalizeForComparison(content);
  return normalized ? normalized.split(" ") : [];
}

function ngramKey(words: string[], start: number): string {
  return words.slice(start, start + NGRAM_WORDS).join(" ");
}

/** Passages of NGRAM_WORDS or more that appear in more than one chapter. */
function repeatedPassages(chapters: Chapter[]): Map<string, OriginalityFinding[]> {
  const owners = new Map<string, Set<number>>();
  const wordsByChapter = new Map<number, string[]>();
  for (const chapter of chapters) {
    const words = chapterWords(chapter.content);
    wordsByChapter.set(chapter.chapterNumber, words);
    for (let index = 0; index + NGRAM_WORDS <= words.length; index += 1) {
      const key = ngramKey(words, index);
      const set = owners.get(key) ?? new Set<number>();
      set.add(chapter.chapterNumber);
      owners.set(key, set);
    }
  }
  const findings = new Map<string, OriginalityFinding[]>();
  for (const chapter of chapters) {
    const words = wordsByChapter.get(chapter.chapterNumber) ?? [];
    const excerpts: OriginalityFinding[] = [];
    const seenStarts = new Set<number>();
    for (let index = 0; index + NGRAM_WORDS <= words.length && excerpts.length < 3; index += 1) {
      const sharedWith = owners.get(ngramKey(words, index));
      if (!sharedWith || sharedWith.size < 2) continue;
      if ([...seenStarts].some((start) => Math.abs(start - index) < NGRAM_WORDS)) continue;
      seenStarts.add(index);
      const others = [...sharedWith].filter((number) => number !== chapter.chapterNumber);
      excerpts.push({
        kind: "repeated_passage",
        excerpt: words.slice(index, index + EXCERPT_WORDS).join(" "),
        detail: `This passage also appears in chapter ${others.join(", chapter ")}. The same passage cannot be published twice in one book.`,
      });
    }
    if (excerpts.length) findings.set(chapter.id, excerpts);
  }
  return findings;
}

function withinChapterRepeats(chapter: Chapter): OriginalityFinding[] {
  const findings: OriginalityFinding[] = [];
  const blocks = normalizeParagraphCasing(chapter.content).split(/\n{2,}/).map((block) => normalizeForComparison(block)).filter((block) => block.split(" ").length >= 8);
  const seen = new Map<string, number>();
  for (const block of blocks) seen.set(block, (seen.get(block) ?? 0) + 1);
  for (const [block, count] of seen) {
    if (count > 1) {
      findings.push({ kind: "repeated_within_chapter", excerpt: block.split(" ").slice(0, EXCERPT_WORDS).join(" "), detail: "This paragraph appears more than once in this chapter." });
      break;
    }
  }
  const sentenceCounts = new Map<string, number>();
  const sentences = normalizeForComparison(chapter.content).split(/(?<=[.!?])\s+/);
  for (const sentence of sentences) {
    const template = sentence.replace(/\b\d+\b/g, "#");
    if (template.split(" ").length < 8) continue;
    sentenceCounts.set(template, (sentenceCounts.get(template) ?? 0) + 1);
  }
  for (const [sentence, count] of sentenceCounts) {
    if (count >= 3) {
      findings.push({ kind: "repeated_within_chapter", excerpt: sentence.split(" ").slice(0, EXCERPT_WORDS).join(" "), detail: "The same sentence pattern repeats through this chapter, which reads as filling rather than writing." });
      break;
    }
  }
  return findings;
}

export function analyzeChapterOriginality(chapter: Chapter, allChapters: Chapter[]): ChapterOriginality {
  const findings: OriginalityFinding[] = [];
  if (chapter.content.trim()) {
    findings.push(...(repeatedPassages(allChapters).get(chapter.id) ?? []));
    const fingerprints = countTemplateFingerprints(chapter.content);
    if (fingerprints.hits >= TEMPLATE_FINGERPRINT_THRESHOLD) {
      findings.push({
        kind: "template_phrase",
        excerpt: fingerprints.phrases.slice(0, 3).join(" · "),
        detail: `This chapter is built from ${fingerprints.hits} of the studio template's stock phrases. Template text is the same for every author who receives it, so it cannot be published as your original work. Rewrite it in your own words, or ask the AI for a fresh draft when it is available.`,
      });
    }
    findings.push(...withinChapterRepeats(chapter));
  }
  return { chapterId: chapter.id, chapterNumber: chapter.chapterNumber, status: findings.length ? "flagged" : "clean", findings };
}

export function analyzeBookOriginality(book: Book): BookOriginality {
  const chapters = book.chapters.map((chapter) => analyzeChapterOriginality(chapter, book.chapters));
  const flaggedChapterNumbers = chapters.filter((chapter) => chapter.status === "flagged").map((chapter) => chapter.chapterNumber);
  return { chapters, flaggedChapterNumbers, clean: flaggedChapterNumbers.length === 0 };
}
