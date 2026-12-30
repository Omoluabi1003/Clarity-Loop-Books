import assert from "node:assert/strict";
import test from "node:test";
import { LEGACY_SAMPLE_SIGNATURE, V3_SAMPLE_COVER, isUntouchedLegacySample, isUntouchedV2Sample, isUntouchedV3Sample, refreshStudioSample } from "../lib/sample-refresh";
import { sampleBooks } from "../lib/templates";
import type { Book } from "../lib/types";

/* Build a book whose writing matches the shipped legacy seed exactly
   (the Jordan Ellis sample), the way a stored library holds it after a
   seed, save and reload round trip. Derived fields (word counts,
   timestamps) may differ; the refresh must not care about those. */
function legacySampleBook(): Book {
  const book = structuredClone(sampleBooks[0]);
  book.title = LEGACY_SAMPLE_SIGNATURE.title;
  book.subtitle = LEGACY_SAMPLE_SIGNATURE.subtitle;
  book.authorName = LEGACY_SAMPLE_SIGNATURE.authorName;
  book.chapters = LEGACY_SAMPLE_SIGNATURE.chapters.map((chapter, index) => ({
    ...book.chapters[index],
    chapterNumber: chapter.chapterNumber,
    title: chapter.title,
    content: chapter.content,
  }));
  return book;
}

test("an untouched legacy sample is recognised", () => {
  assert.equal(isUntouchedLegacySample(legacySampleBook()), true);
});

test("an untouched legacy sample refreshes to the current seed", () => {
  const legacy = legacySampleBook();
  const other = { ...structuredClone(sampleBooks[0]), id: "my-own-book", title: "My Own Book" };
  const library = [legacy, other];
  const refreshed = refreshStudioSample(library);
  assert.notEqual(refreshed, library);
  assert.equal(refreshed.length, 2);
  assert.equal(refreshed[0].title, "Clarity Loop");
  assert.equal(refreshed[0].authorName, "Paul Iyogun");
  assert.equal(refreshed[0].subtitle, "Looking Through the Eyes of a GIS Consultant");
  assert.deepEqual(refreshed[0], sampleBooks[0]);
  // The author's own book beside it is the same object, untouched.
  assert.equal(refreshed[1], other);
});

test("an edited legacy sample is preserved byte for byte", () => {
  const edited = legacySampleBook();
  edited.chapters[0].content = edited.chapters[0].content.replace("tiredness", "weariness");
  const library = [edited];
  const before = JSON.stringify(library);
  const result = refreshStudioSample(library);
  assert.equal(result, library);
  assert.equal(JSON.stringify(result), before);
});

test("a renamed legacy sample is the author's work and is preserved", () => {
  const renamed = legacySampleBook();
  renamed.title = "The Clear Way Forward, Revised";
  const library = [renamed];
  assert.equal(refreshStudioSample(library), library);
  assert.equal(library[0].authorName, "Jordan Ellis");
});

test("a legacy sample with a chapter added or removed is preserved", () => {
  const added = legacySampleBook();
  added.chapters = [...added.chapters, { ...added.chapters[7], id: "c9", chapterNumber: 9, title: "A New Chapter", content: "" }];
  assert.equal(refreshStudioSample([added])[0], added);
  const removed = legacySampleBook();
  removed.chapters = removed.chapters.slice(0, 7);
  assert.equal(refreshStudioSample([removed])[0], removed);
});

test("a library with no sample book is unchanged", () => {
  const own = { ...structuredClone(sampleBooks[0]), id: "someone-elses-book", title: "Not The Sample" };
  const library = [own];
  assert.equal(refreshStudioSample(library), library);
  assert.deepEqual(refreshStudioSample([]), []);
});

test("the current seed is not mistaken for the legacy sample", () => {
  assert.equal(isUntouchedLegacySample(structuredClone(sampleBooks[0])), false);
  const library = [structuredClone(sampleBooks[0])];
  assert.equal(refreshStudioSample(library), library);
});

/* The second shipped generation: Paul's book as it shipped before
   cover art v2, identical writing but no artwork cover yet. */
function v2SampleBook(): Book {
  const book = structuredClone(sampleBooks[0]);
  delete book.coverImageUrl;
  delete book.coverArtUrl;
  return book;
}

test("an untouched v2 sample is recognised", () => {
  assert.equal(isUntouchedV2Sample(v2SampleBook()), true);
  assert.equal(isUntouchedLegacySample(v2SampleBook()), false);
});

test("an untouched v2 sample refreshes to the current seed and gains its cover", () => {
  const library = [v2SampleBook()];
  const refreshed = refreshStudioSample(library);
  assert.notEqual(refreshed, library);
  assert.deepEqual(refreshed[0], sampleBooks[0]);
  assert.equal(refreshed[0].coverImageUrl, "/cover-art/clarity-loop-cover-v2.jpg");
  assert.equal(refreshed[0].subtitle, "Looking Through the Eyes of a GIS Consultant");
});

test("an edited v2 sample is the author's work and is preserved", () => {
  const edited = v2SampleBook();
  edited.chapters[0].content = edited.chapters[0].content.replace("territory", "territory, revised");
  const library = [edited];
  assert.equal(refreshStudioSample(library), library);
  const renamed = v2SampleBook();
  renamed.subtitle = "A Different Subtitle";
  assert.equal(refreshStudioSample([renamed])[0], renamed);
});

test("the current seed refreshes to itself: no churn on load", () => {
  const library = [structuredClone(sampleBooks[0])];
  assert.equal(refreshStudioSample(library), library);
});

/* The third shipped generation: the cover art v2 seed. Its writing is
   the second generation's, word for word; only the cover it shipped
   with tells it apart. */
function v3SampleBook(): Book {
  const book = structuredClone(sampleBooks[0]);
  book.coverArtUrl = V3_SAMPLE_COVER.coverArtUrl;
  book.coverImageUrl = V3_SAMPLE_COVER.coverImageUrl;
  return book;
}

test("an untouched v3 sample is recognised by its shipped cover", () => {
  assert.equal(isUntouchedV3Sample(v3SampleBook()), true);
  assert.equal(isUntouchedV2Sample(v3SampleBook()), true);
  assert.equal(isUntouchedLegacySample(v3SampleBook()), false);
});

test("an untouched v3 sample refreshes and gains the new cover art", () => {
  const library = [v3SampleBook()];
  const refreshed = refreshStudioSample(library);
  assert.notEqual(refreshed, library);
  assert.deepEqual(refreshed[0], sampleBooks[0]);
  assert.equal(refreshed[0].coverArtUrl, "/cover-art/the-river-loop.jpg");
  assert.equal(refreshed[0].coverImageUrl, "/cover-art/clarity-loop-cover-v2.jpg");
});

test("an edited v3 sample is the author's work and is preserved", () => {
  const edited = v3SampleBook();
  edited.chapters[0].content = edited.chapters[0].content.replace("territory", "territory, revised");
  const library = [edited];
  const before = JSON.stringify(library);
  assert.equal(refreshStudioSample(library), library);
  assert.equal(JSON.stringify(library), before);
});

test("a sample wearing the author's own cover is preserved, whatever its writing", () => {
  const ownCover = v2SampleBook();
  ownCover.coverArtUrl = "/cover-art/quiet-dawn.jpg";
  ownCover.coverImageUrl = "data:image/jpeg;base64,/9j/own-work";
  const library = [ownCover];
  assert.equal(isUntouchedV3Sample(ownCover), false);
  assert.equal(refreshStudioSample(library), library);
  assert.equal(library[0].coverImageUrl, "data:image/jpeg;base64,/9j/own-work");
});
