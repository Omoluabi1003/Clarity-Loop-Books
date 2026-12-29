import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { POST as coverArtPOST } from "../app/api/cover-art/route";
import { generateCoverArt } from "../lib/cover-art";
import { COVER_CANVAS, averageLuminance, chooseCoverTextTone, chooseCoverTones, relativeLuminance } from "../lib/cover-compose";
import { buildCoverArtPrompt, COVER_CANDIDATE_LIMIT } from "../lib/cover-prompt";
import { COVER_STYLES, getCoverStyle } from "../lib/cover-styles";
import { renderDocx, renderPdf } from "../lib/export-renderers";
import { sampleBooks } from "../lib/templates";
import type { Book } from "../lib/types";

// ---------------------------------------------------------------------------
// Gallery: at least eight styles across the five named kinds of book, each
// with a recipe in plain words (scene, mood, colours) and a prompt fragment.
// ---------------------------------------------------------------------------

test("cover gallery: at least eight styles across memoir, self-help, faith, business and fiction", () => {
  assert.ok(COVER_STYLES.length >= 8, `expected at least 8 styles, got ${COVER_STYLES.length}`);
  const genres = new Set(COVER_STYLES.map((style) => style.genre));
  for (const genre of ["Memoir", "Self-help", "Faith", "Business", "Fiction"]) {
    assert.ok(genres.has(genre), `gallery is missing a ${genre} style`);
  }
  for (const style of COVER_STYLES) {
    assert.ok(style.name.trim(), "style needs a name");
    assert.ok(style.scene.trim(), `${style.id} needs a plain-words scene`);
    assert.ok(style.mood.trim(), `${style.id} needs a plain-words mood`);
    assert.ok(style.colours.trim(), `${style.id} needs plain-words colours`);
    assert.ok(style.promptFragment.trim(), `${style.id} needs a prompt fragment`);
    assert.equal(getCoverStyle(style.id), style);
  }
});

// ---------------------------------------------------------------------------
// Prompt discipline: one literal subject, photograph feel, no text in the
// image, calm space top and bottom for the typesetting.
// ---------------------------------------------------------------------------

test("cover prompt: carries the author's scene and every discipline rule", () => {
  const style = getCoverStyle("quiet-dawn")!;
  const prompt = buildCoverArtPrompt(style, "my father's boat on the lake behind our house");
  assert.match(prompt, /my father's boat on the lake behind our house/);
  assert.match(prompt, /one single subject only/i);
  assert.match(prompt, /one literal thing/i);
  assert.match(prompt, /real photograph/i);
  assert.match(prompt, /no text in the image/i);
  assert.match(prompt, /no letters/i);
  assert.match(prompt, /no watermark/i);
  assert.match(prompt, /top quarter/i);
  assert.match(prompt, /bottom fifth/i);
  assert.match(prompt, /title can be printed/i);
});

test("cover prompt: an empty scene falls back to the style's own scene", () => {
  const style = getCoverStyle("the-lighthouse")!;
  const prompt = buildCoverArtPrompt(style, "   ");
  assert.ok(prompt.includes(style.promptFragment));
});

// ---------------------------------------------------------------------------
// Typesetting maths: luminance measurement and the light/dark word choice.
// ---------------------------------------------------------------------------

test("cover compose: luminance and tone choice follow the artwork", () => {
  assert.equal(relativeLuminance(0, 0, 0), 0);
  assert.ok(Math.abs(relativeLuminance(255, 255, 255) - 1) < 0.001);
  const white = new Uint8ClampedArray([255, 255, 255, 255, 250, 250, 250, 255]);
  const black = new Uint8ClampedArray([0, 0, 0, 255, 5, 5, 5, 255]);
  assert.ok(averageLuminance(white) > 0.9);
  assert.ok(averageLuminance(black) < 0.05);
  assert.equal(chooseCoverTextTone(averageLuminance(white)), "dark", "light art takes dark words");
  assert.equal(chooseCoverTextTone(averageLuminance(black)), "light", "dark art takes light words");
  const mixed = chooseCoverTones({ titleZoneLuminance: 0.9, authorZoneLuminance: 0.05 });
  assert.deepEqual(mixed, { title: "dark", author: "light" });
  assert.equal(COVER_CANVAS.width, 1600);
  assert.equal(COVER_CANVAS.height, 2560);
});

// ---------------------------------------------------------------------------
// Generation: parses image parts, walks the model chain, caps candidates,
// and returns null (never invented art) when every model fails.
// ---------------------------------------------------------------------------

const TINY_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

function fakeFetch(responder: (url: string) => { ok: boolean; payload?: unknown }) {
  return (async (url: string) => {
    const { ok, payload } = responder(String(url));
    return { ok, json: async () => payload ?? {} } as Response;
  }) as unknown as typeof fetch;
}

const IMAGE_PAYLOAD = { candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: TINY_PNG_BASE64 } }] } }] };

test("cover art: a model answer becomes candidate data URLs, capped at the limit", async () => {
  const fetchFn = fakeFetch(() => ({ ok: true, payload: IMAGE_PAYLOAD }));
  const result = await generateCoverArt("prompt", { fetchFn, apiKey: "test-key", candidates: COVER_CANDIDATE_LIMIT });
  assert.ok(result);
  assert.equal(result.images.length, COVER_CANDIDATE_LIMIT);
  assert.ok(result.images.every((image) => image.startsWith("data:image/png;base64,")));
});

test("cover art: a failed first model falls through to the next one", async () => {
  const fetchFn = fakeFetch((url) => (url.includes("gemini-2.5-flash-image") ? { ok: false } : { ok: true, payload: IMAGE_PAYLOAD }));
  const result = await generateCoverArt("prompt", { fetchFn, apiKey: "test-key", candidates: 1 });
  assert.ok(result);
  assert.equal(result.model, "gemini-3.1-flash-image");
});

test("cover art: total failure returns null instead of invented artwork", async () => {
  const fetchFn = fakeFetch(() => ({ ok: false }));
  assert.equal(await generateCoverArt("prompt", { fetchFn, apiKey: "test-key" }), null);
  assert.equal(await generateCoverArt("prompt", { fetchFn, apiKey: "" }), null);
});

// ---------------------------------------------------------------------------
// Route: bad requests get clean answers, and with no working image service
// the route says cover art is not available yet (503), never a fake cover.
// ---------------------------------------------------------------------------

test("cover art route: an unknown style is a clean 400", async () => {
  const response = await coverArtPOST(new Request("http://localhost/api/cover-art", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.41" }, body: JSON.stringify({ styleId: "not-a-style", scene: "a boat" }) }));
  assert.equal(response.status, 400);
});

test("cover art route: no image service answers with the honest unavailable state", async () => {
  const saved = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const response = await coverArtPOST(new Request("http://localhost/api/cover-art", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.42" }, body: JSON.stringify({ styleId: "quiet-dawn", scene: "a boat at dawn" }) }));
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.code, "cover_art_unavailable");
    assert.match(body.error, /not available yet/i);
  } finally {
    if (saved !== undefined) process.env.GEMINI_API_KEY = saved;
  }
});

// ---------------------------------------------------------------------------
// Exports: the author's cover (uploaded or composed) is page one of both
// files; a book without one still exports with the designed cover.
// ---------------------------------------------------------------------------

function bookWithCover(): Book {
  const book = structuredClone(sampleBooks[0]);
  book.coverImageUrl = `data:image/png;base64,${TINY_PNG_BASE64}`;
  return book;
}

test("export: the PDF opens with the author's cover image", async () => {
  const pdf = await renderPdf(bookWithCover());
  assert.match(pdf.toString("latin1"), /\/Subtype \/Image/, "PDF should embed the cover as an image");
  const without = await renderPdf(structuredClone(sampleBooks[0]));
  assert.ok(without.length > 1000, "a book without a cover image still exports");
});

test("cover display: a book with a cover image paints it, not the designed gradient", () => {
  // Regression contract: the flat theme layer sets background-image with
  // !important, which silently overrode the inline cover image and left
  // the navy gradient showing in the workspace and My Books. The image
  // must travel through the --cover-image variable and the .has-image
  // rule so it actually paints.
  const component = readFileSync(new URL("../components/GeneratedCover.tsx", import.meta.url), "utf8");
  assert.match(component, /has-image/);
  assert.match(component, /--cover-image/);
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /\.generated-cover\.has-image\{background-image:var\(--cover-image\)!important/);
});

test("export: the DOCX opens with the author's cover image", async () => {
  const docx = await renderDocx(bookWithCover());
  assert.match(docx.toString("latin1"), /word\/media\//, "DOCX should carry the cover in its media parts");
});
