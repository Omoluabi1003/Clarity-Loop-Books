import { CREATION_PATH_CONFIG } from "./creation-paths";
import { getGenreProfile } from "./genre-intelligence";
import type { BookDNA, BookForm } from "./types";

// The wizard stores the author's answers as one idea text made of
// "Field label: answer" blocks (see canonicalIdea in NewBookWizard).
// The labels are the studio's questions, not the author's words. The
// first version of the promise builder cut the idea at the first
// sentence mark, which for a question label produced a promise ending
// "centered on Where did this idea come from" (audit item B8). This
// helper strips a known wizard label from the front of each block and
// returns the first real sentence the author wrote.
const WIZARD_FIELD_LABELS = new Set(
  Object.values(CREATION_PATH_CONFIG).flatMap((path) => path.stepOne.fields.map((field) => field.label)),
);

export function ideaLeadText(idea: string): string {
  for (const block of (idea || "").split(/\n{2,}/)) {
    let text = block.trim();
    if (!text) continue;
    for (const label of WIZARD_FIELD_LABELS) {
      if (text.startsWith(`${label}:`)) {
        text = text.slice(label.length + 1).trim();
        break;
      }
    }
    if (!text || /^not provided$/i.test(text)) continue;
    const sentence = text.split(/(?<=[.!?])\s+/)[0].trim().replace(/[.!?]+$/, "");
    if (sentence) return sentence;
  }
  return "";
}

export function buildBookDna(form: BookForm, confirmedCreativeIntent = form.confirmedCreativeIntent): BookDNA {
  const authoritativeType = confirmedCreativeIntent?.bookType || form.genre;
  const genreProfile = getGenreProfile(authoritativeType);
  const corePromise = confirmedCreativeIntent?.emotionalPromise || `Give ${form.targetAudience} a meaningful, genre-appropriate experience centered on ${ideaLeadText(form.idea) || form.title}.`;
  return {
    promise: corePromise,
    corePromise,
    tone: confirmedCreativeIntent?.tone || form.tone,
    audience: form.targetAudience,
    readingLevel: "Clear, audience-aware, and appropriate to the selected book type",
    voice: genreProfile.toneGuidance,
    themes: form.idea.split(/\W+/).filter((word) => word.length > 5).slice(0, 5),
    styleRules: [`Honor the conventions of ${genreProfile.label}`, ...genreProfile.requiredElements.slice(0, 3).map((item) => `Include ${item}`), ...genreProfile.forbiddenPatterns.slice(0, 2).map((item) => `Avoid ${item}`)],
    thesis: form.idea,
    bookType: authoritativeType,
    genreProfile,
    readerExperience: confirmedCreativeIntent?.readerExperience || genreProfile.readerExpectation,
    narrativeMode: confirmedCreativeIntent?.narrativeMode || genreProfile.narrativeStructure,
    creativeMode: genreProfile.creativeMode,
    requiredElements: genreProfile.requiredElements,
    forbiddenPatterns: genreProfile.forbiddenPatterns,
    toneGuidance: genreProfile.toneGuidance,
    chapterStructureHint: genreProfile.narrativeStructure,
    openingStyleOptions: genreProfile.openingStyles,
    uniqueCreativeInstructions: [`Make the selected book type (${authoritativeType}) authoritative.`, `Use ${confirmedCreativeIntent?.chapterNamingStyle || genreProfile.preferredChapterPatterns.join(", ")} as chapter-title guidance.`, `Mine the author's topic and source details for specific imagery, tensions, people, stakes, and language.`],
    confirmedCreativeIntent,
  };
}
