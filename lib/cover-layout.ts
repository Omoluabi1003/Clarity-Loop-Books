// Typesetting for the generated placeholder cover. The old cover let the
// browser wrap the title inside a narrow box, which crushed titles like
// "The Clear Way Forward" into one word per line. This layout chooses
// balanced lines up front and a font size driven by the longest line, so
// the longest word always fits the cover width. One word per line is
// treated as a defect, not a style: it is only allowed when a title is
// so long that no arrangement with fuller lines exists. Pure and unit
// tested; the component only renders what this returns.

export interface CoverTitleLayout {
  lines: string[];
  longestLineChars: number;
  /** Font size in container query width units (percent of cover width). */
  fontSizeCqw: number;
}

interface Arrangement {
  lines: string[];
  longest: number;
  shortest: number;
}

/** Every way to split the word list into exactly n consecutive lines. */
function partitions(words: string[], n: number): string[][][] {
  if (n === 1) return [[words]];
  const results: string[][][] = [];
  for (let take = 1; take <= words.length - (n - 1); take += 1) {
    for (const rest of partitions(words.slice(take), n - 1)) {
      results.push([words.slice(0, take), ...rest]);
    }
  }
  return results;
}

function scoreArrangement(lines: string[]): number {
  const lengths = lines.map((line) => line.length);
  const longest = Math.max(...lengths);
  const shortest = Math.min(...lengths);
  return longest + 0.6 * (longest - shortest);
}

function bestForLineCount(words: string[], lineCount: number): Arrangement | null {
  // When there are enough words, every line must carry at least two of
  // them. That single rule is what stops the one word per line crush.
  const requireFullLines = words.length >= lineCount * 2;
  let best: Arrangement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const groups of partitions(words, lineCount)) {
    if (requireFullLines && groups.some((group) => group.length < 2)) continue;
    const lines = groups.map((group) => group.join(" "));
    const score = scoreArrangement(lines);
    if (score < bestScore) {
      bestScore = score;
      const lengths = lines.map((line) => line.length);
      best = { lines, longest: Math.max(...lengths), shortest: Math.min(...lengths) };
    }
  }
  return best;
}

export interface CoverSubtitleLayout {
  lines: string[];
  longestLineChars: number;
  /** Font size in container query width units (percent of cover width). */
  fontSizeCqw: number;
}

/**
 * The subtitle's measured typesetting. Real covers print the subtitle as
 * a quieter line under the title: smaller type, and long subtitles wrap
 * into balanced lines instead of being squeezed onto one line or dropped
 * altogether. Same discipline as the title (balanced lines, no one-word
 * lines when a fuller arrangement exists), sized to sit clearly below
 * the title in the hierarchy: for the same words it always comes out
 * smaller than layoutCoverTitle would set them.
 */
export function layoutCoverSubtitle(subtitle: string, maxLines = 3): CoverSubtitleLayout {
  const words = subtitle.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return { lines: [], longestLineChars: 0, fontSizeCqw: 0 };
  if (words.length > 24) {
    const lines: string[] = [];
    const perLine = Math.ceil(words.length / maxLines);
    for (let index = 0; index < words.length; index += perLine) lines.push(words.slice(index, index + perLine).join(" "));
    const longestLineChars = Math.max(...lines.map((line) => line.length));
    return { lines, longestLineChars, fontSizeCqw: Math.max(3.2, Math.min(7.2, 168 / longestLineChars)) };
  }
  let best: Arrangement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  const maxTry = Math.min(maxLines, words.length);
  for (let lineCount = 1; lineCount <= maxTry; lineCount += 1) {
    const candidate = bestForLineCount(words, lineCount);
    if (!candidate) continue;
    const score = scoreArrangement(candidate.lines) + (lineCount - 1) * 2.5;
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  const lines = best?.lines ?? [words.join(" ")];
  const longestLineChars = Math.max(...lines.map((line) => line.length));
  // Serif italic averages a touch narrower than the title face; size so
  // the longest line fills at most about 90 percent of the cover width,
  // and cap the size well under the title's so the hierarchy holds.
  const fontSizeCqw = Math.max(3.2, Math.min(7.2, 168 / Math.max(1, longestLineChars)));
  return { lines, longestLineChars, fontSizeCqw };
}

export function layoutCoverTitle(title: string, maxLines = 4): CoverTitleLayout {
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return { lines: [""], longestLineChars: 0, fontSizeCqw: 16 };
  // Very long titles skip the exhaustive search and take even chunks.
  if (words.length > 24) {
    const lines: string[] = [];
    const perLine = Math.ceil(words.length / maxLines);
    for (let index = 0; index < words.length; index += perLine) lines.push(words.slice(index, index + perLine).join(" "));
    const longestLineChars = Math.max(...lines.map((line) => line.length));
    return { lines, longestLineChars, fontSizeCqw: Math.max(6.5, Math.min(17, 176 / longestLineChars)) };
  }
  let best: Arrangement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  const maxTry = Math.min(maxLines, words.length);
  for (let lineCount = 1; lineCount <= maxTry; lineCount += 1) {
    const candidate = bestForLineCount(words, lineCount);
    if (!candidate) continue;
    // Each extra line costs height on a small cover, so a split has to
    // earn its place with a clearly shorter longest line.
    const score = scoreArrangement(candidate.lines) + (lineCount - 1) * 2.5;
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  const lines = best?.lines ?? [words.join(" ")];
  const longestLineChars = Math.max(...lines.map((line) => line.length));
  // Georgia-like serif averages about 0.52em per character. Size so the
  // longest line fills at most about 92 percent of the cover width.
  const fontSizeCqw = Math.max(6.5, Math.min(17, 176 / Math.max(1, longestLineChars)));
  return { lines, longestLineChars, fontSizeCqw };
}
