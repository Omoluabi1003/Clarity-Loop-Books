// The languages a book can be written in. These are exactly the eight
// locales the app ships real dictionaries for (lib/i18n/config.ts). The
// brain is instructed to write in the book's language; the deterministic
// studio fallback only writes English and is labelled that way wherever
// its output appears in a non-English book.

export interface BookLanguage {
  code: string;
  /** Name used inside brain prompts, in English so the instruction is clear. */
  promptName: string;
  /** Label shown to authors in the wizard. */
  label: string;
}

export const BOOK_LANGUAGES: BookLanguage[] = [
  { code: "en", promptName: "English", label: "English" },
  { code: "fr", promptName: "French", label: "Français" },
  { code: "es", promptName: "Spanish", label: "Español" },
  { code: "ar", promptName: "Arabic", label: "العربية" },
  { code: "de", promptName: "German", label: "Deutsch" },
  { code: "zh-CN", promptName: "Simplified Chinese", label: "中文" },
  { code: "yo", promptName: "Yoruba", label: "Yorùbá" },
  { code: "sw", promptName: "Swahili", label: "Swahili" },
];

export const DEFAULT_BOOK_LANGUAGE = "en";

export function normalizeBookLanguage(value: unknown): string {
  return typeof value === "string" && BOOK_LANGUAGES.some((language) => language.code === value) ? value : DEFAULT_BOOK_LANGUAGE;
}

export function bookLanguagePromptName(value: unknown): string {
  const code = normalizeBookLanguage(value);
  return BOOK_LANGUAGES.find((language) => language.code === code)?.promptName ?? "English";
}

export function isEnglishBook(value: unknown): boolean {
  return normalizeBookLanguage(value) === DEFAULT_BOOK_LANGUAGE;
}

/** One plain instruction line for a brain prompt. Empty for English books,
    so existing English prompts stay byte for byte what they were. */
export function bookLanguageInstruction(value: unknown): string {
  if (isEnglishBook(value)) return "";
  const name = bookLanguagePromptName(value);
  return `The book's language is ${name}. Write every word of the content in ${name}: titles, summaries, outlines and prose. Do not mix in English except for names that are normally kept as they are.`;
}
