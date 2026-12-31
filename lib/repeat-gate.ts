// Repeat gate. Paul's rule (2026-12-30): "We need to rule out any repeat
// in the chapters built by AI."
//
// The Originality Shield in lib/originality.ts already FLAGS repeats in a
// finished manuscript, at Checks and Export time. This gate runs EARLIER,
// at generation time: every AI or fallback chapter draft is scanned before
// it is returned as a usable draft, repeating passages are sent back to
// the brain for a targeted rewrite of only those passages, and a draft
// that still repeats after the bounded repair loop comes back flagged,
// never passed off as clean.
//
// The scan is deterministic and local (no extra model or paid API call):
// - exact repeated sentences of REPEATED_SENTENCE_MIN_WORDS+ words, matched
//   against every other chapter of the same book and against the draft
//   itself;
// - repeated REPEATED_SHINGLE_WORDS-word shingles (the same window the
//   Originality Shield uses), cross-chapter and within the draft;
// - near-duplicate paragraphs: Jaccard similarity over normalized word
//   sets, at or above NEAR_DUPLICATE_PARAGRAPH_SIMILARITY, for paragraphs
//   of NEAR_DUPLICATE_MIN_PARAGRAPH_WORDS+ words, cross-chapter and
//   within the draft (an exactly repeated paragraph scores 1.0).
//
// Vocabulary and phrasing follow the Originality Shield's findings so the
// studio speaks about repeats in one voice everywhere.

import { normalizeForComparison, normalizeParagraphCasing } from "./quality";
import type { Chapter } from "./types";

export const REPEATED_SENTENCE_MIN_WORDS = 6;
export const REPEATED_SHINGLE_WORDS = 10;
export const NEAR_DUPLICATE_PARAGRAPH_SIMILARITY = 0.8;
export const NEAR_DUPLICATE_MIN_PARAGRAPH_WORDS = 20;
/** Auto-strip in the deterministic fallback uses a stricter bar than the
    flagging scan: only a paragraph that is a near-exact copy is removed
    without the author seeing it. */
export const STRIP_PARAGRAPH_SIMILARITY = 0.9;
/** Bounded brain repair attempts per chapter run. Generation can never
    loop forever: after this many targeted rewrites, whatever repeats are
    left are reported, not hidden. */
export const REPEAT_GATE_MAX_REPAIRS = 2;

const MAX_FINDINGS = 8;
const EXCERPT_WORDS = 14;

export type RepeatFindingKind = "repeated_sentence" | "repeated_phrase" | "near_duplicate_paragraph" | "repeated_within_chapter";

export interface RepeatFinding {
  kind: RepeatFindingKind;
  /** The repeating text (normalized, as the Originality Shield reports). */
  excerpt: string;
  /** Chapter the passage was repeated from, or null when the repeat is
      inside the draft itself. */
  sourceChapterNumber: number | null;
  detail: string;
}

export type RepeatGateStatus = "clean" | "flagged";

export interface RepeatGateReport {
  status: RepeatGateStatus;
  findings: RepeatFinding[];
}

function wordsOf(text: string): string[] {
  const normalized = normalizeForComparison(text);
  return normalized ? normalized.split(" ") : [];
}

function paragraphsOf(content: string): string[] {
  return normalizeParagraphCasing(content)
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block && !block.startsWith("#"));
}

function sentencesOf(content: string): string[] {
  const sentences: string[] = [];
  for (const paragraph of paragraphsOf(content)) {
    const parts = paragraph.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [];
    for (const part of parts) {
      const sentence = part.trim();
      if (wordsOf(sentence).length >= REPEATED_SENTENCE_MIN_WORDS) sentences.push(sentence);
    }
  }
  return sentences;
}

function shinglesOf(words: string[]): Map<string, number> {
  const shingles = new Map<string, number>();
  for (let index = 0; index + REPEATED_SHINGLE_WORDS <= words.length; index += 1) {
    const key = words.slice(index, index + REPEATED_SHINGLE_WORDS).join(" ");
    shingles.set(key, index);
  }
  return shingles;
}

function wordSet(text: string): Set<string> {
  return new Set(wordsOf(text));
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return shared / (a.size + b.size - shared);
}

function excerptOf(text: string): string {
  return wordsOf(text).slice(0, EXCERPT_WORDS).join(" ");
}

/**
 * Scan one generated draft for repeats against every other chapter of the
 * same book (pass chapters with the draft's own chapter already removed)
 * and against itself. Returns at most MAX_FINDINGS findings, cross-chapter
 * findings first.
 */
export function scanDraftForRepeats(draftContent: string, otherChapters: Chapter[]): RepeatFinding[] {
  const findings: RepeatFinding[] = [];
  const seenKeys = new Set<string>();
  const add = (finding: RepeatFinding) => {
    const key = `${finding.kind}:${finding.sourceChapterNumber ?? "self"}:${finding.excerpt}`;
    if (seenKeys.has(key) || findings.length >= MAX_FINDINGS) return;
    // Shingles are the noisiest signal: cap them so sentence and
    // paragraph findings, which name the repeat most clearly, always
    // have room in the report.
    if (finding.kind === "repeated_phrase" && findings.filter((item) => item.kind === "repeated_phrase").length >= 3) return;
    seenKeys.add(key);
    findings.push(finding);
  };
  if (!draftContent.trim()) return findings;

  const others = otherChapters.filter((chapter) => chapter.content?.trim());

  // Exact repeated sentences, cross-chapter then within the draft.
  const otherSentences = new Map<string, number>();
  for (const chapter of others) {
    for (const sentence of sentencesOf(chapter.content)) {
      const key = normalizeForComparison(sentence);
      if (!otherSentences.has(key)) otherSentences.set(key, chapter.chapterNumber);
    }
  }
  const draftSentences = sentencesOf(draftContent);
  const ownSentences = new Set<string>();
  for (const sentence of draftSentences) {
    const key = normalizeForComparison(sentence);
    const source = otherSentences.get(key);
    if (source !== undefined) {
      add({
        kind: "repeated_sentence",
        excerpt: excerptOf(sentence),
        sourceChapterNumber: source,
        detail: `This sentence also appears in chapter ${source}. The same sentence cannot be published twice in one book.`,
      });
    } else if (ownSentences.has(key)) {
      add({
        kind: "repeated_within_chapter",
        excerpt: excerptOf(sentence),
        sourceChapterNumber: null,
        detail: "This sentence appears more than once in this chapter.",
      });
    }
    ownSentences.add(key);
  }

  // Repeated 10-word shingles, cross-chapter then within the draft.
  const draftWords = wordsOf(draftContent);
  const draftShingles = shinglesOf(draftWords);
  const otherShingles = new Map<string, number>();
  for (const chapter of others) {
    for (const key of shinglesOf(wordsOf(chapter.content)).keys()) {
      if (!otherShingles.has(key)) otherShingles.set(key, chapter.chapterNumber);
    }
  }
  for (const [key, index] of draftShingles) {
    const source = otherShingles.get(key);
    if (source !== undefined) {
      add({
        kind: "repeated_phrase",
        excerpt: draftWords.slice(index, index + EXCERPT_WORDS).join(" "),
        sourceChapterNumber: source,
        detail: `This passage also appears in chapter ${source}. The same passage cannot be published twice in one book.`,
      });
    }
  }
  const ownShingleCounts = new Map<string, number>();
  for (let index = 0; index + REPEATED_SHINGLE_WORDS <= draftWords.length; index += 1) {
    const key = draftWords.slice(index, index + REPEATED_SHINGLE_WORDS).join(" ");
    ownShingleCounts.set(key, (ownShingleCounts.get(key) ?? 0) + 1);
  }
  for (const [key, count] of ownShingleCounts) {
    if (count < 2) continue;
    // A shingle repeated inside the draft is already reported when the
    // whole sentence or paragraph repeats; only add it when the sentence
    // scan did not already cover this stretch.
    if (findings.some((finding) => finding.kind === "repeated_within_chapter" && key.startsWith(finding.excerpt.split(" ").slice(0, 6).join(" ")))) continue;
    add({
      kind: "repeated_within_chapter",
      excerpt: key.split(" ").slice(0, EXCERPT_WORDS).join(" "),
      sourceChapterNumber: null,
      detail: "This passage appears more than once in this chapter.",
    });
  }

  // Near-duplicate paragraphs (Jaccard over word sets), cross-chapter
  // then within the draft.
  const draftParagraphs = paragraphsOf(draftContent)
    .map((text) => ({ text, words: wordsOf(text), set: wordSet(text) }))
    .filter((paragraph) => paragraph.words.length >= NEAR_DUPLICATE_MIN_PARAGRAPH_WORDS);
  const otherParagraphs = others.flatMap((chapter) =>
    paragraphsOf(chapter.content)
      .map((text) => ({ words: wordsOf(text), set: wordSet(text), chapterNumber: chapter.chapterNumber }))
      .filter((paragraph) => paragraph.words.length >= NEAR_DUPLICATE_MIN_PARAGRAPH_WORDS),
  );
  draftParagraphs.forEach((paragraph, paragraphIndex) => {
    for (const other of otherParagraphs) {
      const similarity = jaccardSimilarity(paragraph.set, other.set);
      if (similarity >= NEAR_DUPLICATE_PARAGRAPH_SIMILARITY) {
        add({
          kind: "near_duplicate_paragraph",
          excerpt: excerptOf(paragraph.text),
          sourceChapterNumber: other.chapterNumber,
          detail: `This paragraph is a near-duplicate of a paragraph in chapter ${other.chapterNumber} (${Math.round(similarity * 100)}% of its words are the same). One book cannot publish the same paragraph twice.`,
        });
        break;
      }
    }
    for (let earlier = 0; earlier < paragraphIndex; earlier += 1) {
      const similarity = jaccardSimilarity(paragraph.set, draftParagraphs[earlier].set);
      if (similarity >= NEAR_DUPLICATE_PARAGRAPH_SIMILARITY) {
        add({
          kind: "repeated_within_chapter",
          excerpt: excerptOf(paragraph.text),
          sourceChapterNumber: null,
          detail: "This paragraph appears more than once in this chapter, in the same or nearly the same words.",
        });
        break;
      }
    }
  });

  return findings;
}

export function repeatGateReport(draftContent: string, otherChapters: Chapter[]): RepeatGateReport {
  const findings = scanDraftForRepeats(draftContent, otherChapters);
  return { status: findings.length ? "flagged" : "clean", findings };
}

/** Plain list of the repeats, for the brain's repair prompt and for the
    author-facing response: what repeats, and where it came from. */
export function describeRepeatFindings(findings: RepeatFinding[]): string {
  return findings
    .map((finding, index) => `${index + 1}. "${finding.excerpt}" — ${finding.sourceChapterNumber !== null ? `repeated from chapter ${finding.sourceChapterNumber}` : "repeated inside this draft itself"}`)
    .join("\n");
}

/**
 * Deterministic repair for the fallback writer, which has no brain to
 * rewrite with: drop a draft paragraph only when it is a near-exact copy
 * (at or above STRIP_PARAGRAPH_SIMILARITY) of a paragraph in another
 * chapter or of an earlier paragraph in the same draft. Anything less
 * exact stays in the draft and is reported by the scan instead, so text
 * is never silently rewritten or removed on a judgement call.
 */
export function stripRepeatedParagraphs(content: string, otherChapters: Chapter[]): string {
  const otherSets = otherChapters
    .filter((chapter) => chapter.content?.trim())
    .flatMap((chapter) => paragraphsOf(chapter.content).map((text) => ({ normalized: normalizeForComparison(text), set: wordSet(text) })));
  const keptSets: Array<{ normalized: string; set: Set<string> }> = [];
  const blocks = normalizeParagraphCasing(content).split(/\n{2,}/);
  const kept = blocks.filter((block) => {
    const trimmed = block.trim();
    if (!trimmed || trimmed.startsWith("#")) return Boolean(trimmed);
    const normalized = normalizeForComparison(trimmed);
    const set = wordSet(trimmed);
    const repeatsOther = otherSets.some((other) => other.normalized === normalized || (set.size >= 8 && jaccardSimilarity(set, other.set) >= STRIP_PARAGRAPH_SIMILARITY));
    const repeatsOwn = keptSets.some((keptSet) => keptSet.normalized === normalized || (set.size >= 8 && jaccardSimilarity(set, keptSet.set) >= STRIP_PARAGRAPH_SIMILARITY));
    if (repeatsOther || repeatsOwn) return false;
    keptSets.push({ normalized, set });
    return true;
  });
  return kept.join("\n\n");
}
