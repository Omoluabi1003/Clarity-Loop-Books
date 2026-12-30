// Shared audiobook voice list and file naming. This module is safe to
// import from client components: it holds no API key, makes no calls,
// and uses no server-only APIs. The narration engine in lib/audiobook.ts
// (server-only) maps these plain names to the same prebuilt voices.

export interface AudiobookVoice {
  id: string;
  label: string;
  description: string;
  voiceName: string;
}

// Plain names an author can choose without knowing model jargon, each
// mapped to a prebuilt Gemini voice name verified in Google's official
// speech generation docs on 2026-12-30: Callirrhoe (Easy-going), Kore
// (Firm), Zephyr (Bright), Orus (Firm), Charon (Informative), Puck
// (Upbeat).
export const AUDIOBOOK_VOICES: AudiobookVoice[] = [
  { id: "warm-female", label: "Warm Female", description: "Easy going and warm, good for memoir and devotionals.", voiceName: "Callirrhoe" },
  { id: "clear-female", label: "Clear Female", description: "Firm and clear, good for business and teaching.", voiceName: "Kore" },
  { id: "bright-female", label: "Bright Female", description: "Bright and lively, good for stories and childrens books.", voiceName: "Zephyr" },
  { id: "deep-male", label: "Deep Male", description: "Firm and grounded, good for memoir and history.", voiceName: "Orus" },
  { id: "calm-male", label: "Calm Male", description: "Steady and informative, good for nonfiction.", voiceName: "Charon" },
  { id: "friendly-male", label: "Friendly Male", description: "Upbeat and friendly, good for self help and coaching.", voiceName: "Puck" },
];

export const DEFAULT_AUDIOBOOK_VOICE_ID = "warm-female";

export function getAudiobookVoice(id: string | undefined | null): AudiobookVoice {
  return AUDIOBOOK_VOICES.find((voice) => voice.id === id) ?? AUDIOBOOK_VOICES[0];
}

export function audiobookFilename(bookTitle: string, chapterNumber: number, chapterTitle: string): string {
  const slug = (value: string) => value.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-|-$/g, "").toLocaleLowerCase();
  const bookPart = slug(bookTitle) || "book";
  const chapterPart = slug(chapterTitle);
  const number = String(Math.max(1, Math.round(chapterNumber) || 1)).padStart(2, "0");
  return chapterPart ? `${bookPart}-chapter-${number}-${chapterPart}.wav` : `${bookPart}-chapter-${number}.wav`;
}
