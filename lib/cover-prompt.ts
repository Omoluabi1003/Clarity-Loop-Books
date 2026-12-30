// The Cover Studio art prompt. Paul's cover discipline, written once and
// used for every request: one literal subject, a photograph feel, no text
// of any kind in the image (the app typesets the title and author itself,
// because image models garble lettering), and calm space at the top and
// bottom of the frame so the typesetting has somewhere clean to sit.
// Pure and unit tested: the rules below are the contract.

import type { CoverStyle } from "./cover-styles";

// Cheapest first. Google deprecated gemini-2.5-flash-image (shut down
// 15 March 2027) and names gemini-3.1-flash-lite-image as its replacement,
// so the chain starts there: it is also the lowest price per image on the
// paid tier. The stronger models stay behind it as fallbacks.
export const COVER_ART_MODELS = ["gemini-3.1-flash-lite-image", "gemini-3.1-flash-image", "gemini-3-pro-image"] as const;

/** How many candidate covers one generation request may return. */
export const COVER_CANDIDATE_LIMIT = 3;

export function buildCoverArtPrompt(style: CoverStyle, scene: string): string {
  const subject = scene.trim() ? scene.trim().replace(/\s+/g, " ") : style.promptFragment;
  return [
    "Book cover artwork, portrait orientation, taller than it is wide.",
    `Subject: ${subject}.`,
    "Show one single subject only, one literal thing, shown clearly in the middle of the frame.",
    "Make it look like a real photograph, natural light, true colours, no illustration style and no painterly effect.",
    `Mood and colours: ${style.mood}. ${style.colours}.`,
    "Absolutely no text in the image: no letters, no words, no numbers, no title, no author name, no watermark, no logo, no sign of any kind.",
    "Keep the top quarter and the bottom fifth of the frame calm and uncluttered, with plain tones, so a book title can be printed at the top and the author name at the bottom later.",
  ].join(" ");
}
