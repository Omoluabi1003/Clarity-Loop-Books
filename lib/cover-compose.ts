// Typesetting maths for the composed cover. The drawing itself happens on
// a canvas in components/CoverStudio.tsx; everything decidable without a
// canvas lives here so it can be unit tested: the ebook canvas size, the
// relative luminance of a patch of artwork, and the light-or-dark choice
// for the words printed over it. The rule is simple and honest: measure
// the artwork where the words will sit, then print ivory words on dark
// art and midnight words on light art, whichever reads clearly.

/** Ebook cover canvas: the 1600 x 2560 size the ebook stores ask for. */
export const COVER_CANVAS = { width: 1600, height: 2560 } as const;

export type CoverTextTone = "light" | "dark";
export type CoverTitlePlacement = "top" | "bottom";

export interface CoverTextColors {
  genre: string;
  title: string;
  subtitle: string;
  rule: string;
  author: string;
}

const LIGHT_TEXT: CoverTextColors = {
  genre: "#e8c877",
  title: "#f7f0e3",
  subtitle: "#e6dcc4",
  rule: "#c89a4b",
  author: "#e8c877",
};

const DARK_TEXT: CoverTextColors = {
  genre: "#8a6a25",
  title: "#101d35",
  subtitle: "#3d4c66",
  rule: "#b3852f",
  author: "#7a5c1e",
};

export function coverTextColors(tone: CoverTextTone): CoverTextColors {
  return tone === "light" ? LIGHT_TEXT : DARK_TEXT;
}

/** sRGB relative luminance of one pixel, 0 (black) to 1 (white). */
export function relativeLuminance(red: number, green: number, blue: number): number {
  const channel = (value: number) => {
    const s = Math.max(0, Math.min(255, value)) / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue);
}

/** Mean relative luminance of an RGBA pixel buffer (canvas ImageData). */
export function averageLuminance(rgba: ArrayLike<number>): number {
  const pixels = Math.floor(rgba.length / 4);
  if (!pixels) return 0;
  let total = 0;
  for (let index = 0; index < pixels; index += 1) {
    total += relativeLuminance(rgba[index * 4], rgba[index * 4 + 1], rgba[index * 4 + 2]);
  }
  return total / pixels;
}

/**
 * Pick the word tone for a patch of artwork with the given mean
 * luminance. Light patches (above the threshold) take dark words; dark
 * and mid-tone patches take light words, which stay readable over the
 * widest range of photographic art.
 */
export function chooseCoverTextTone(zoneLuminance: number): CoverTextTone {
  return zoneLuminance >= 0.45 ? "dark" : "light";
}

/**
 * The tone for a whole cover: the title zone decides the title words and
 * the author zone decides the author words. When the two ends disagree,
 * each end still gets the tone that reads on its own patch.
 */
export function chooseCoverTones(input: { titleZoneLuminance: number; authorZoneLuminance: number }): { title: CoverTextTone; author: CoverTextTone } {
  return { title: chooseCoverTextTone(input.titleZoneLuminance), author: chooseCoverTextTone(input.authorZoneLuminance) };
}
