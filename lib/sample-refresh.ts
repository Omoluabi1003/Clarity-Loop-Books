import { sampleBooks } from "./templates";
import type { Book } from "./types";

/* Safe sample refresh.
 *
 * The studio sample book used to ship as "The Clear Way Forward" by
 * Jordan Ellis. It now ships as Paul Iyogun's own "Clarity Loop". A seed
 * change alone never reaches a library that is already saved on an
 * author's device, so on load the stored library is checked for the old
 * sample IN ITS UNTOUCHED SEEDED STATE and only then replaced with the
 * new sample.
 *
 * The same rule now covers the second shipped generation too: the
 * Paul Iyogun seed as it shipped before cover art v2 (flat drawn cover,
 * no artwork) refreshes to the current seed, which gives his book its
 * generated artwork cover. Its writing is held in V2_SAMPLE_SIGNATURE.
 *
 * And it covers the third: the cover art v2 seed itself, whose writing
 * is identical to the second generation, refreshes when its cover is
 * still exactly the cover that generation shipped (held in
 * V3_SAMPLE_COVER), so the book gains the owner's chosen cover art.
 * A book whose writing matches but whose cover is anything else - an
 * author's own upload, their own composed cover - is the author's work
 * and is never touched.
 *
 * The fourth generation is the seed as it shipped with the owner's
 * chosen cover art in place (V4_SAMPLE_COVER) and chapters 2 to 8 still
 * empty shells. Its writing is again the second generation's, so the
 * cover is what marks it. It refreshes to the current seed so the book
 * gains its written-out manuscript: every chapter carries real sample
 * prose, the way a book in progress actually reads. A library already
 * holding the current seed's writing is current by definition and is
 * never churned.
 *
 * The current seed also carries an explicit sample marker (isSample)
 * and a real saved timestamp, where the seed once shipped with the
 * words "Updated recently" in place of a date. A stored library
 * holding the current seed's writing untouched but saved before the
 * marker existed gets the marker and, when its timestamp is not a
 * real date, the seed's real timestamp stamped onto its sample. That
 * is all that changes: the words are the seed's own, so nothing the
 * author wrote is touched, and once stamped the library is returned
 * unchanged on every later load.
 *
 * "Untouched" is decided by the writing itself: the book's title,
 * subtitle and author name, and every chapter's number, title and text
 * must match a shipped seed exactly (LEGACY_SAMPLE_SIGNATURE or
 * V2_SAMPLE_SIGNATURE, each extracted from its seed). View counts, word-count recomputation,
 * save timestamps and other derived fields are ignored on purpose:
 * merely opening the sample does not disqualify it. But ANY edit to the
 * words - a renamed book or chapter, a changed sentence, a chapter added
 * or removed - breaks the match, and the book is then the author's real
 * work: it is never touched. Books with any other id are never touched
 * under any condition. This is the Strike 1 rule applied to the seed:
 * no silent overwrite of anything a person wrote. */
export const LEGACY_SAMPLE_SIGNATURE = {
  "id": "clear-way-forward",
  "title": "The Clear Way Forward",
  "subtitle": "A practical guide to making confident decisions",
  "authorName": "Jordan Ellis",
  "chapters": [
    {
      "chapterNumber": 1,
      "title": "When the Path Feels Foggy",
      "content": "There is a particular kind of tiredness that comes from carrying a decision you have not made. It follows you from room to room, quietly asking for attention.\n\nMost of us assume clarity arrives like a flash of light. In practice, it is more often built through a series of small, honest questions. The goal is not to see the entire road. It is to see enough of the next step to begin."
    },
    {
      "chapterNumber": 2,
      "title": "The Noise Around the Decision",
      "content": ""
    },
    {
      "chapterNumber": 3,
      "title": "Name What Matters Most",
      "content": ""
    },
    {
      "chapterNumber": 4,
      "title": "Make the Smallest Honest Move",
      "content": ""
    },
    {
      "chapterNumber": 5,
      "title": "Trust the Evidence You Create",
      "content": ""
    },
    {
      "chapterNumber": 6,
      "title": "When the Plan Changes",
      "content": ""
    },
    {
      "chapterNumber": 7,
      "title": "Build a Clarity Practice",
      "content": ""
    },
    {
      "chapterNumber": 8,
      "title": "The Way Forward Is Made",
      "content": ""
    }
  ]
} as {
  id: string;
  title: string;
  subtitle: string;
  authorName: string;
  chapters: { chapterNumber: number; title: string; content: string }[];
};

/* The second shipped generation: Paul Iyogun's "Clarity Loop" exactly
   as it shipped before cover art v2, writing only. A stored library
   holding this book untouched refreshes to the current seed so the
   book gains its generated artwork cover and full typeset name. */
export const V2_SAMPLE_SIGNATURE = {
  "id": "clear-way-forward",
  "title": "Clarity Loop",
  "subtitle": "Looking Through the Eyes of a GIS Consultant",
  "authorName": "Paul Iyogun",
  "chapters": [
    {
      "chapterNumber": 1,
      "title": "The Map Is Not the Territory",
      "content": "Every map I have ever made began with a lie I did not know I was telling. Not a deliberate lie. The database said the parcel ended at the fence line, the aerial photograph agreed, and the record had carried the same quiet error for eleven years. Then I stood on the ground with a GPS receiver in my hand, and the ground told me a different story. That is the first lesson my profession taught me, and it has never left me: the map is not the territory.\n\nI came to geographic information systems after years in information technology, in machine rooms where the work was keeping systems alive that other people depended on without ever seeing. Networks, servers, backups running at hours when the building stood empty. IT taught me respect for what happens underneath. GIS taught me respect for what happens out there, beyond the screen, where the data claims to describe a world that is busy changing without asking our permission.\n\nTechnology has given us extraordinary instruments. We can hold a whole county inside a laptop. We can ask a machine to read a million records before breakfast, and now we have artificial intelligence that can draft, sort and predict at a speed no team of people will ever match. I use these tools every working day, and I am grateful for them. But a tool is only as honest as the person willing to go and check. The satellite does not know the road washed out last spring. The model does not know the family that moved away. Ground truth is not a technical term to me anymore. It is a discipline of humility.\n\nThis book is my attempt to close a loop: between the map and the ground, between the system and the person it was built to serve, between reality as it is and the virtuosity we keep promising ourselves that technology will deliver. I am a consultant, not a guru. What follows is simply what I have seen, standing in both worlds for twenty years, with a receiver in one hand and a keyboard under the other."
    },
    {
      "chapterNumber": 2,
      "title": "Everything Is a Layer",
      "content": ""
    },
    {
      "chapterNumber": 3,
      "title": "Twenty Years in the Machine Room",
      "content": ""
    },
    {
      "chapterNumber": 4,
      "title": "Clean Data, Clear Decisions",
      "content": ""
    },
    {
      "chapterNumber": 5,
      "title": "The Machine That Learns the Map",
      "content": ""
    },
    {
      "chapterNumber": 6,
      "title": "When the System Goes Down",
      "content": ""
    },
    {
      "chapterNumber": 7,
      "title": "Bridging the Divide",
      "content": ""
    },
    {
      "chapterNumber": 8,
      "title": "The Loop Closes",
      "content": ""
    }
  ]
} as {
  id: string;
  title: string;
  subtitle: string;
  authorName: string;
  chapters: { chapterNumber: number; title: string; content: string }[];
};

type SampleSignature = typeof LEGACY_SAMPLE_SIGNATURE;

function matchesSampleSignature(book: Book, signature: SampleSignature): boolean {
  if (book.id !== signature.id) return false;
  if (book.title !== signature.title) return false;
  if (book.subtitle !== signature.subtitle) return false;
  if (book.authorName !== signature.authorName) return false;
  if (!Array.isArray(book.chapters) || book.chapters.length !== signature.chapters.length) return false;
  return signature.chapters.every((signatureChapter, index) => {
    const chapter = book.chapters[index];
    return chapter.chapterNumber === signatureChapter.chapterNumber
      && chapter.title === signatureChapter.title
      && chapter.content === signatureChapter.content;
  });
}

/* The third shipped generation: the cover art v2 seed. Its writing is
   the second generation's writing, word for word, so the writing
   signature cannot tell the two apart; the cover can. This is the exact
   cover state that generation shipped: the first generated atlas
   artwork and the cover composed from it. (The picture files serve
   with immutable caching, so a changed picture always carries a new
   name; the cover state is therefore a reliable generation marker.) */
export const V3_SAMPLE_COVER = {
  coverArtUrl: "/cover-art/atlas.jpg",
  coverImageUrl: "/cover-art/clarity-loop-cover.jpg",
} as const;

/* The fourth shipped generation: the seed with the owner's chosen
   cover art (the river loop) in place and chapters 2 to 8 still empty.
   Its writing is the second generation's writing; this cover pair is
   the exact state that generation shipped. */
export const V4_SAMPLE_COVER = {
  coverArtUrl: "/cover-art/the-river-loop.jpg",
  coverImageUrl: "/cover-art/clarity-loop-cover-v2.jpg",
} as const;

/* The current seed's own writing, drawn from the seed itself: a stored
   book whose words already match it IS the current sample (or the
   author's own development of it) and is never refreshed. */
function currentSeedSignature(): SampleSignature {
  const seed = sampleBooks[0];
  return {
    id: seed.id,
    title: seed.title,
    subtitle: seed.subtitle,
    authorName: seed.authorName,
    chapters: seed.chapters.map((chapter) => ({
      chapterNumber: chapter.chapterNumber,
      title: chapter.title,
      content: chapter.content,
    })),
  };
}

export function isCurrentSeedSample(book: Book): boolean {
  return matchesSampleSignature(book, currentSeedSignature());
}

export function isUntouchedLegacySample(book: Book): boolean {
  return matchesSampleSignature(book, LEGACY_SAMPLE_SIGNATURE);
}

export function isUntouchedV2Sample(book: Book): boolean {
  return matchesSampleSignature(book, V2_SAMPLE_SIGNATURE);
}

/* A book from the third shipped generation, untouched: the second
   generation's writing, still wearing the cover that generation
   shipped. */
export function isUntouchedV3Sample(book: Book): boolean {
  return isUntouchedV2Sample(book)
    && book.coverArtUrl === V3_SAMPLE_COVER.coverArtUrl
    && book.coverImageUrl === V3_SAMPLE_COVER.coverImageUrl;
}

/* A book from the fourth shipped generation, untouched: the second
   generation's writing (chapters 2 to 8 still empty), still wearing
   the owner's chosen cover art exactly as that generation shipped. */
export function isUntouchedV4Sample(book: Book): boolean {
  return isUntouchedV2Sample(book)
    && book.coverArtUrl === V4_SAMPLE_COVER.coverArtUrl
    && book.coverImageUrl === V4_SAMPLE_COVER.coverImageUrl;
}

/* Return the library with an untouched earlier sample (any shipped
   generation) replaced by the current seed. When there is nothing safe to refresh, the SAME array
   is returned, so callers can rely on reference equality for "no
   change" and a refreshed library is persisted by the normal autosave. */
export function refreshStudioSample(books: Book[]): Book[] {
  const index = books.findIndex((book) => book.id === LEGACY_SAMPLE_SIGNATURE.id);
  if (index === -1) return books;
  const stored = books[index];
  // The legacy book always refreshes; it predates the cover fields
  // entirely, and its writing is a stranger's, not the author's.
  if (isUntouchedLegacySample(stored)) {
    const next = books.slice();
    next[index] = structuredClone(sampleBooks[0]);
    return next;
  }
  // A book already carrying the current seed's writing IS the current
  // sample: nothing to refresh, and the same array goes back so no
  // save is triggered. The one repair allowed here is the sample
  // marker itself: a library saved before the marker shipped gets it
  // stamped, along with a real timestamp when the stored one is not
  // a date, and is then left alone for good.
  if (isCurrentSeedSample(stored)) {
    const timestampIsReal = !Number.isNaN(Date.parse(stored.updatedAt));
    if (stored.isSample === true && timestampIsReal) return books;
    const next = books.slice();
    next[index] = {
      ...stored,
      isSample: true,
      updatedAt: timestampIsReal ? stored.updatedAt : sampleBooks[0].updatedAt,
    };
    return next;
  }
  if (!isUntouchedV2Sample(stored)) return books;
  // Refresh only from a known shipped cover state: no cover at all
  // (the second generation), the third generation's shipped cover, or
  // the fourth generation's shipped cover. Any other cover is the
  // author's own work on the book - an upload, a composed cover of
  // their own - and is never touched.
  const noCover = stored.coverImageUrl == null && stored.coverArtUrl == null;
  if (!noCover && !isUntouchedV3Sample(stored) && !isUntouchedV4Sample(stored)) return books;
  const next = books.slice();
  next[index] = structuredClone(sampleBooks[0]);
  return next;
}
