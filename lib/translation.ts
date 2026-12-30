// Server-only translation engine. This file is imported only by API
// routes under app/api, never by client components. It translates
// through the same Gemini brain path the writing studio uses
// (lib/brain.ts generateText, GEMINI_API_KEY read on the server),
// one chapter at a time, so a long book is many small honest calls
// and the studio can show real progress, keep finished chapters when
// a later one fails, and resume where it stopped.
//
// Fidelity rules, enforced by the prompts and the chunking:
//   - the text is split on paragraph breaks and translated in chunks
//     of whole paragraphs, then rejoined with the same blank-line
//     breaks, so chapter structure and paragraph breaks survive;
//   - the brain is told to return only the translation: no commentary,
//     no labels, no added headings, names and numbers kept as they are;
//   - when the brain does not answer, the functions return null and
//     the routes answer 503. There is no fallback writer for
//     translation: a studio-written "translation" would be a lie.

import { generateText, type BrainGenerateFn } from "./brain";
import { countWords } from "./book-budget";
import { bookLanguagePromptName, normalizeBookLanguage } from "./book-language";
import type { Book, Chapter } from "./types";

/** Paragraphs are grouped into brain calls of about this many words. */
export const TRANSLATION_CHUNK_WORDS = 900;

export function splitParagraphs(content: string): string[] {
  return content.replace(/\r\n/g, "\n").split(/\n\s*\n/).map((paragraph) => paragraph.trim()).filter(Boolean);
}

/** Group whole paragraphs into chunks of at most maxWords words each. A single paragraph longer than the limit travels alone. */
export function chunkParagraphs(paragraphs: string[], maxWords: number = TRANSLATION_CHUNK_WORDS): string[] {
  const chunks: string[] = [];
  let current: string[] = [];
  let currentWords = 0;
  for (const paragraph of paragraphs) {
    const words = countWords(paragraph);
    if (current.length > 0 && currentWords + words > maxWords) {
      chunks.push(current.join("\n\n"));
      current = [];
      currentWords = 0;
    }
    current.push(paragraph);
    currentWords += words;
  }
  if (current.length > 0) chunks.push(current.join("\n\n"));
  return chunks;
}

export function buildTranslationPrompt(text: string, targetLanguageName: string, context: string): string {
  return `Translate the ${context} below into ${targetLanguageName}.

Rules:
- Return ONLY the translation. No commentary, no labels, no notes, no quotation marks added around it.
- Keep the same paragraph breaks: paragraphs are separated by a blank line, and the translation must keep exactly the same paragraph breaks in the same places.
- Keep names of people and places as they are. Keep numbers, dates and chapter references as they are.
- Translate faithfully and completely, in a natural ${targetLanguageName} voice suited to a published book. Do not shorten, summarise or add anything.

<text>
${text}
</text>`;
}

/** Strip the wrappers a model sometimes adds around an otherwise clean translation. */
export function cleanBrainTranslation(text: string): string {
  let cleaned = text.trim();
  const fenced = /^```[a-z-]*\n([\s\S]*?)\n?```$/i.exec(cleaned);
  if (fenced) cleaned = fenced[1].trim();
  cleaned = cleaned.replace(/^(translation|translated text)\s*:\s*/i, "");
  return cleaned.trim();
}

function chunkTokenBudget(text: string): number {
  return Math.min(8192, Math.max(1000, Math.ceil(countWords(text) * 2.4)));
}

export interface TranslatedText {
  text: string;
  model: string;
}

/** Translate one piece of text (a chunk, a title, a summary). Null when the brain does not answer. */
export async function translateText(
  text: string,
  targetLanguage: string,
  context: string,
  generate: BrainGenerateFn = generateText,
): Promise<TranslatedText | null> {
  const trimmed = text.trim();
  if (!trimmed) return { text: "", model: "" };
  const targetName = bookLanguagePromptName(normalizeBookLanguage(targetLanguage));
  const result = await generate(buildTranslationPrompt(trimmed, targetName, context), {
    maxOutputTokens: chunkTokenBudget(trimmed),
    temperature: 0.3,
  });
  if (!result) return null;
  const cleaned = cleanBrainTranslation(result.text);
  return cleaned ? { text: cleaned, model: result.model } : null;
}

/** Translate a whole chapter body, chunk by chunk, preserving paragraph breaks. Null when any chunk fails. */
export async function translateChapterContent(
  content: string,
  targetLanguage: string,
  generate: BrainGenerateFn = generateText,
): Promise<TranslatedText | null> {
  const paragraphs = splitParagraphs(content);
  if (paragraphs.length === 0) return { text: "", model: "" };
  const chunks = chunkParagraphs(paragraphs);
  const translatedChunks: string[] = [];
  let model = "";
  for (const chunk of chunks) {
    const result = await translateText(chunk, targetLanguage, "book chapter text", generate);
    if (!result) return null;
    translatedChunks.push(result.text);
    model = result.model || model;
  }
  return { text: translatedChunks.join("\n\n"), model };
}

export interface TranslatedChapterFields {
  title: string;
  summary: string;
  content: string;
  model: string;
}

/** Translate one chapter's title, summary and body. Null when the brain fails on any part. */
export async function translateChapterFields(
  chapter: Chapter,
  targetLanguage: string,
  generate: BrainGenerateFn = generateText,
): Promise<TranslatedChapterFields | null> {
  const title = await translateText(chapter.title, targetLanguage, "chapter title", generate);
  if (!title) return null;
  let summary = "";
  if (chapter.summary?.trim()) {
    const translatedSummary = await translateText(chapter.summary, targetLanguage, "chapter summary", generate);
    if (!translatedSummary) return null;
    summary = translatedSummary.text;
  }
  const content = await translateChapterContent(chapter.content ?? "", targetLanguage, generate);
  if (!content) return null;
  return { title: title.text, summary, content: content.text, model: content.model || title.model };
}

export interface TranslatedBookMeta {
  title: string;
  subtitle: string;
  authorBio: string;
  closingNotes: string;
  model: string;
}

/** Translate the book's front-of-book fields. Fields the book does not have stay empty. Null when the brain fails on any present field. */
export async function translateBookMetaFields(
  book: Pick<Book, "title" | "subtitle" | "authorBio" | "closingNotes">,
  targetLanguage: string,
  generate: BrainGenerateFn = generateText,
): Promise<TranslatedBookMeta | null> {
  const title = await translateText(book.title, targetLanguage, "book title", generate);
  if (!title) return null;
  const meta: TranslatedBookMeta = { title: title.text, subtitle: "", authorBio: "", closingNotes: "", model: title.model };
  const fields: [keyof TranslatedBookMeta, string | undefined, string][] = [
    ["subtitle", book.subtitle, "book subtitle"],
    ["authorBio", book.authorBio, "author biography"],
    ["closingNotes", book.closingNotes, "closing notes of a book"],
  ];
  for (const [key, value, context] of fields) {
    if (value?.trim()) {
      const translated = await translateText(value, targetLanguage, context, generate);
      if (!translated) return null;
      meta[key] = translated.text;
      meta.model = translated.model || meta.model;
    }
  }
  return meta;
}
