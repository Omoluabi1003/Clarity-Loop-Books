import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { POST as coverArtPOST } from "../app/api/cover-art/route";
import { generateCoverArt } from "../lib/cover-art";
import { COVER_CANVAS, averageLuminance, chooseCoverTextTone, chooseCoverTones, relativeLuminance } from "../lib/cover-compose";
import { layoutCoverSubtitle, layoutCoverTitle } from "../lib/cover-layout";
import { buildCoverArtPrompt, COVER_ART_MODELS, COVER_CANDIDATE_LIMIT } from "../lib/cover-prompt";
import { COVER_STYLES, getCoverStyle } from "../lib/cover-styles";
import { COVER_ART_STORE_MAX_HEIGHT, COVER_ART_STORE_MAX_WIDTH, COVER_UPLOAD_MAX_HEIGHT, COVER_UPLOAD_MAX_WIDTH, coverUploadTargetSize, estimateDataUrlBytes, initialCoverArt } from "../lib/cover-image";
import { loadStudioState, saveStudioState, type StudioStorageLike } from "../lib/persistence";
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
  const fetchFn = fakeFetch((url) => (url.includes("gemini-3.1-flash-lite-image") ? { ok: false } : { ok: true, payload: IMAGE_PAYLOAD }));
  const result = await generateCoverArt("prompt", { fetchFn, apiKey: "test-key", candidates: 1 });
  assert.ok(result);
  assert.equal(result.model, "gemini-3.1-flash-image");
});

test("cover art: the model chain starts with the current lite image model, not the deprecated one", () => {
  assert.equal(COVER_ART_MODELS[0], "gemini-3.1-flash-lite-image");
  assert.ok(!COVER_ART_MODELS.includes("gemini-2.5-flash-image" as never), "gemini-2.5-flash-image is deprecated and shuts down on 15 March 2027");
});

test("cover art: total failure returns null instead of invented artwork", async () => {
  const fetchFn = fakeFetch(() => ({ ok: false }));
  assert.equal(await generateCoverArt("prompt", { fetchFn, apiKey: "test-key", cloudflareAccountId: "", cloudflareApiToken: "" }), null);
  assert.equal(await generateCoverArt("prompt", { fetchFn, apiKey: "", cloudflareAccountId: "", cloudflareApiToken: "" }), null);
});

// ---------------------------------------------------------------------------
// Free route: Cloudflare Workers AI (FLUX.1 schnell) goes first when it
// is configured, one call per candidate with the account id in the path
// and the token as a Bearer header, and a Cloudflare failure falls back
// to the Gemini chain instead of giving up.
// ---------------------------------------------------------------------------

test("cover art: the free Cloudflare route answers first when configured", async () => {
  const seen: { url: string; authorization?: string }[] = [];
  const fetchFn = (async (url: string, init?: { headers?: Record<string, string> }) => {
    seen.push({ url: String(url), authorization: init?.headers?.Authorization });
    return { ok: true, json: async () => ({ success: true, errors: [], result: { image: TINY_PNG_BASE64 } }) } as Response;
  }) as unknown as typeof fetch;
  const result = await generateCoverArt("prompt", { fetchFn, apiKey: "", cloudflareAccountId: "acct-123", cloudflareApiToken: "tok-xyz", candidates: 2 });
  assert.ok(result);
  assert.equal(result.model, "@cf/black-forest-labs/flux-1-schnell");
  assert.equal(result.images.length, 2);
  assert.ok(result.images.every((image) => image.startsWith("data:image/jpeg;base64,")));
  assert.equal(seen.length, 2);
  assert.ok(seen.every((call) => call.url === "https://api.cloudflare.com/client/v4/accounts/acct-123/ai/run/@cf/black-forest-labs/flux-1-schnell"));
  assert.ok(seen.every((call) => call.authorization === "Bearer tok-xyz"));
});

test("cover art: the Cloudflare request body is prompt and steps only, with no seed field", async () => {
  // Production proved this the hard way on 2026-12-30: Cloudflare
  // rejects a seed field outright (HTTP 400, error 5006, "Additional or
  // unevaluated properties '/seed'"), which killed every generation
  // call at input validation. Pin the exact body shape so the field
  // cannot creep back in silently.
  const bodies: unknown[] = [];
  const fetchFn = (async (_url: string, init?: { body?: string }) => {
    bodies.push(init?.body ? JSON.parse(init.body) : null);
    return { ok: true, json: async () => ({ success: true, errors: [], result: { image: TINY_PNG_BASE64 } }) } as Response;
  }) as unknown as typeof fetch;
  const result = await generateCoverArt("a lighthouse at dawn", { fetchFn, apiKey: "", cloudflareAccountId: "acct-123", cloudflareApiToken: "tok-xyz", candidates: 2 });
  assert.ok(result);
  assert.equal(bodies.length, 2);
  for (const body of bodies) {
    assert.deepEqual(body, { prompt: "a lighthouse at dawn", steps: 4 }, "the Cloudflare body must be exactly prompt and steps, with no seed field");
  }
});

test("cover art: a Cloudflare failure falls back to the Gemini chain", async () => {
  const fetchFn = fakeFetch((url) => (url.includes("api.cloudflare.com") ? { ok: false } : { ok: true, payload: IMAGE_PAYLOAD }));
  const result = await generateCoverArt("prompt", { fetchFn, apiKey: "test-key", cloudflareAccountId: "acct-123", cloudflareApiToken: "tok-xyz", candidates: 1 });
  assert.ok(result);
  assert.equal(result.model, "gemini-3.1-flash-lite-image");
});

test("cover choice: tapping a gallery picture loads its artwork, and a real button offers the same choice", () => {
  const studio = readFileSync(new URL("../components/CoverStudio.tsx", import.meta.url), "utf8");
  assert.match(studio, /chooseGalleryArtwork\(item\)/, "a gallery tap must load the artwork, not only highlight the card");
  assert.match(studio, /cover-use-gallery-btn/, "the choose action must be a full size button, not a small text link");
  assert.match(studio, /Use the \{style\.name\} picture/, "the button must name the picture it will use");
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

// ---------------------------------------------------------------------------
// Subtitle: the book's full name belongs on its face. The subtitle is
// typeset under the title on every cover path (drawn fallback, composed
// canvas, gallery sample), wrapped and shrunk by measured layout, and
// the sample book's whole name stands on its composed cover, which the
// exports place as page one.
// ---------------------------------------------------------------------------

test("subtitle layout: a long subtitle wraps into balanced lines and stays quieter than the title", () => {
  const subtitle = "Looking Through the Eyes of a GIS Consultant";
  const layout = layoutCoverSubtitle(subtitle);
  assert.ok(layout.lines.length >= 2, "the sample subtitle must wrap, not squeeze onto one line");
  assert.equal(layout.lines.join(" "), subtitle, "wrapping must not lose or add a word");
  for (const line of layout.lines) {
    assert.ok(line.trim().split(/\s+/).length >= 2 || layout.lines.length === 1, "no one-word lines when fuller lines exist");
  }
  const titleLayout = layoutCoverTitle(subtitle);
  assert.ok(layout.fontSizeCqw < titleLayout.fontSizeCqw, "the subtitle must set smaller than the title would");
  const longer = layoutCoverSubtitle("How twenty years of maps, machines and data taught one consultant to trust the ground over the screen");
  assert.ok(longer.fontSizeCqw < layout.fontSizeCqw, "a longer subtitle sets smaller still");
  assert.ok(longer.lines.length >= 2 && longer.lines.length <= 3);
  assert.deepEqual(layoutCoverSubtitle("   ").lines, []);
  assert.deepEqual(layoutCoverSubtitle("").lines, []);
});

test("subtitle display: the drawn cover and the composed canvas both typeset the subtitle", () => {
  const drawn = readFileSync(new URL("../components/GeneratedCover.tsx", import.meta.url), "utf8");
  assert.match(drawn, /layoutCoverSubtitle/);
  assert.match(drawn, /cover-subtitle/);
  assert.match(drawn, /book\.subtitle/);
  const studio = readFileSync(new URL("../components/CoverStudio.tsx", import.meta.url), "utf8");
  assert.match(studio, /layoutCoverSubtitle/, "the canvas must lay the subtitle out, not squeeze it");
  assert.doesNotMatch(studio, /italic 46px/, "the old fixed one-line subtitle size must be gone");
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /\.generated-cover \.cover-subtitle\{/);
});

test("cover image cascade: a book's own cover outranks the palette designs", () => {
  // The palette backgrounds (.atlas, .gold) are painted with !important;
  // the has-image rule must come after them in the file or a composed
  // artwork cover stays hidden under the flat design.
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const imageRule = css.lastIndexOf(".generated-cover.has-image{");
  assert.ok(imageRule > css.indexOf(".generated-cover.atlas{"), "has-image must follow the atlas palette rule");
  assert.ok(imageRule > css.lastIndexOf(".generated-cover.gold{"), "has-image must follow the gold palette rules");
});

/** The artwork ships as base64 text under cover-art-src/ and is served
 *  by the /cover-art route; decode a stored file back to its picture. */
function storedArtwork(url: string): Buffer {
  const file = new URL(`../cover-art-src/${url.split("/").pop()}.b64`, import.meta.url);
  assert.ok(existsSync(file), `stored artwork is missing for ${url}`);
  return Buffer.from(readFileSync(file, "utf8").replace(/\s/g, ""), "base64");
}

test("gallery art: every style carries a real generated artwork file", () => {
  for (const style of COVER_STYLES) {
    assert.match(style.artUrl, /^\/cover-art\/[\w.-]+$/, `${style.id} artUrl must stay on the first-party cover art route`);
    const data = storedArtwork(style.artUrl);
    assert.ok(data.length > 20_000, `${style.id} artwork looks like a placeholder (too small)`);
    assert.equal(data[0], 0xff, `${style.id} artwork is not a JPEG`);
    assert.equal(data[1], 0xd8, `${style.id} artwork is not a JPEG`);
  }
});

test("cover credits: every shipped artwork file is accounted for in CREDITS.md", () => {
  const credits = readFileSync(new URL("../public/covers/CREDITS.md", import.meta.url), "utf8");
  assert.match(credits, /not photographs/i, "credits must say plainly that the artwork is not photographs");
  assert.match(credits, /generated/i, "credits must say the artwork was generated");
  const shipped = readdirSync(new URL("../cover-art-src/", import.meta.url))
    .filter((name) => name.endsWith(".jpg.b64"))
    .map((name) => name.replace(/\.b64$/, ""));
  assert.ok(shipped.length >= 12, `expected at least 12 shipped artwork files, got ${shipped.length}`);
  for (const file of shipped) {
    assert.ok(credits.includes(file), `CREDITS.md does not account for ${file}`);
  }
  const studio = readFileSync(new URL("../components/CoverStudio.tsx", import.meta.url), "utf8");
  assert.match(studio, /made for Clarity Loop with an AI image tool/, "the studio must tell the author the gallery art is generated");
  assert.match(studio, /They are not photographs/, "the studio must not let the gallery art pass as photographs");
});

test("sample book: the full name stands on its composed cover", () => {
  const sample = sampleBooks[0];
  assert.equal(sample.title, "Clarity Loop");
  assert.equal(sample.subtitle, "Looking Through the Eyes of a GIS Consultant");
  assert.equal(sample.authorName, "Paul Iyogun");
  assert.equal(sample.coverArtUrl, "/cover-art/the-river-loop.jpg");
  assert.equal(sample.coverImageUrl, "/cover-art/clarity-loop-cover-v2.jpg");
  for (const url of [sample.coverArtUrl!, sample.coverImageUrl!]) {
    const data = storedArtwork(url);
    assert.ok(data.length > 20_000, `sample cover asset at ${url} looks like a placeholder`);
    assert.equal(data[0], 0xff, `sample cover asset at ${url} is not a JPEG`);
    assert.equal(data[1], 0xd8, `sample cover asset at ${url} is not a JPEG`);
  }
});

test("export: the sample book's composed cover is page one of both files", async () => {
  const sample = structuredClone(sampleBooks[0]);
  const pdf = await renderPdf(sample);
  assert.match(pdf.toString("latin1"), /\/Subtype \/Image/, "the PDF must open with the composed cover image");
  const docx = await renderDocx(sample);
  assert.match(docx.toString("latin1"), /word\/media\//, "the DOCX must open with the composed cover image");
});

// ---------------------------------------------------------------------------
// Upload persistence: the cover that wiped off on refresh (Paul,
// 2026-12-30). The uploaded photo was stored raw at full resolution,
// blew the localStorage quota, the save failed silently while the
// studio said "your cover is set", and the refresh loaded the last
// good save — without the cover. The fix: shrink on intake, keep only
// the shrunk art beside the composed cover, speak success only when
// the save landed, and reopen the studio with the saved art in place.
// ---------------------------------------------------------------------------

test("cover upload sizing: a phone photo is fitted inside the cover bounds, never enlarged", () => {
  const landscape = coverUploadTargetSize(4032, 3024);
  assert.ok(landscape.width <= COVER_UPLOAD_MAX_WIDTH && landscape.height <= COVER_UPLOAD_MAX_HEIGHT);
  assert.ok(Math.abs(landscape.width / landscape.height - 4032 / 3024) < 0.01, "aspect must be preserved");
  const portrait = coverUploadTargetSize(3024, 4032);
  assert.ok(portrait.width <= COVER_UPLOAD_MAX_WIDTH && portrait.height <= COVER_UPLOAD_MAX_HEIGHT);
  assert.ok(Math.abs(portrait.width / portrait.height - 3024 / 4032) < 0.01, "aspect must be preserved");
  assert.deepEqual(coverUploadTargetSize(600, 900), { width: 600, height: 900 }, "a small picture is never enlarged");
  assert.deepEqual(coverUploadTargetSize(0, 0), { width: 0, height: 0 });
});

test("cover upload sizing: data URL byte estimates follow the base64 weight", () => {
  assert.equal(estimateDataUrlBytes(`data:image/png;base64,${TINY_PNG_BASE64}`), Buffer.from(TINY_PNG_BASE64, "base64").length);
  assert.equal(estimateDataUrlBytes("/cover-art/the-river-loop.jpg"), 0, "a served path is not a data URL");
  const rawPhoto = `data:image/jpeg;base64,${"A".repeat(6_000_000)}`;
  assert.ok(estimateDataUrlBytes(rawPhoto) > 4_000_000, "a full-size phone photo weighs megabytes as base64 text");
});

function memoryStorage(capBytes = Number.POSITIVE_INFINITY): StudioStorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      if (value.length > capBytes) {
        const error = new Error("quota") as Error & { code?: number };
        error.name = "QuotaExceededError";
        error.code = 22;
        throw error;
      }
      map.set(key, value);
    },
    removeItem: (key) => { map.delete(key); },
  };
}

test("cover persistence: an uploaded cover survives a save and reload round trip", () => {
  const storage = memoryStorage();
  const book = structuredClone(sampleBooks[0]);
  book.coverImageUrl = `data:image/jpeg;base64,${TINY_PNG_BASE64}`;
  book.coverArtUrl = `data:image/jpeg;base64,${TINY_PNG_BASE64}`;
  const saved = saveStudioState(storage, [book], []);
  assert.deepEqual(saved, { ok: true });
  const loaded = loadStudioState(storage);
  assert.equal(loaded.status, "loaded");
  if (loaded.status === "loaded") {
    assert.equal(loaded.books[0].coverImageUrl, book.coverImageUrl, "the cover must still be on the book after a reload");
    assert.equal(loaded.books[0].coverArtUrl, book.coverArtUrl, "the artwork must still be on the book after a reload");
  }
});

test("cover persistence: a raw full-size photo blows a capped store, a shrunk cover fits", () => {
  // A ~5 MB ceiling stands in for the browser's localStorage cap. The
  // old shape (raw photo, stored twice over as composed cover plus
  // original) cannot land; the new shape (shrunk art only) can.
  const capped = memoryStorage(5_000_000);
  const rawBook = structuredClone(sampleBooks[0]);
  rawBook.coverImageUrl = `data:image/jpeg;base64,${"A".repeat(4_000_000)}`;
  rawBook.coverArtUrl = `data:image/jpeg;base64,${"A".repeat(4_000_000)}`;
  const rawResult = saveStudioState(capped, [rawBook], []);
  assert.equal(rawResult.ok, false, "the raw photo save must fail against the cap, as it did on Paul's phone");
  if (!rawResult.ok) assert.equal(rawResult.reason, "quota");

  const shrunkBook = structuredClone(sampleBooks[0]);
  shrunkBook.coverImageUrl = `data:image/jpeg;base64,${TINY_PNG_BASE64}`;
  shrunkBook.coverArtUrl = `data:image/jpeg;base64,${TINY_PNG_BASE64}`;
  assert.deepEqual(saveStudioState(capped, [shrunkBook], []), { ok: true }, "the shrunk cover must fit the same store");
});

test("cover persistence: a quota failure is reported, never dressed as success", () => {
  const full = memoryStorage(10);
  const result = saveStudioState(full, [structuredClone(sampleBooks[0])], []);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, "quota");
    assert.match(result.message, /storage is full/i);
  }
  const studio = readFileSync(new URL("../components/CoverStudio.tsx", import.meta.url), "utf8");
  assert.match(studio, /applyCoverUpdate/, "cover saves must go through the result-checking road");
  assert.match(studio, /could not be saved on this device/, "a failed save must say so plainly in the studio");
  assert.match(studio, /!result\.ok/, "the success words must be conditional on the save result");
  const bookStudio = readFileSync(new URL("../components/BookStudio.tsx", import.meta.url), "utf8");
  assert.match(bookStudio, /const updateBook = \(next: Book\): StudioSaveResult/, "updateBook must hand its save result back to callers");
});

test("cover reopen: the studio opens with the book's saved artwork in the panel", () => {
  const uploaded = initialCoverArt({ coverArtUrl: `data:image/jpeg;base64,${TINY_PNG_BASE64}`, coverImageUrl: `data:image/jpeg;base64,${TINY_PNG_BASE64}` });
  assert.equal(uploaded?.source, "upload");
  assert.ok(uploaded?.art.startsWith("data:image/jpeg;base64,"));
  const pictureOnly = initialCoverArt({ coverImageUrl: `data:image/jpeg;base64,${TINY_PNG_BASE64}` });
  assert.equal(pictureOnly?.source, "upload", "a book saved with the picture itself as cover reopens with that picture");
  const gallery = initialCoverArt({ coverArtUrl: "/cover-art/atlas.jpg", coverImageUrl: "/cover-art/clarity-loop-cover.jpg" });
  assert.equal(gallery?.source, "gallery");
  assert.equal(initialCoverArt({ coverImageUrl: "/cover-art/clarity-loop-cover-v2.jpg" }), null, "a designed sample cover alone does not open the typeset panel");
  assert.equal(initialCoverArt({}), null);
  const studio = readFileSync(new URL("../components/CoverStudio.tsx", import.meta.url), "utf8");
  assert.match(studio, /initialCoverArt\(book\)/, "the studio must hydrate its panel from the book");
  assert.match(studio, /downscaleImageFile/, "uploads must be shrunk on intake, not stored raw");
  assert.match(studio, /shrinkCoverDataUrl/, "artwork stored beside the composed cover must be the shrunk copy");
});

// ---------------------------------------------------------------------------
// Cover retention, second failure (Paul's phone, after the first fix was
// live): the cover was still not retained. Two causes, both pinned here.
// ---------------------------------------------------------------------------

test("cover retention: updateBook hands its save result back inside the function, not just in its signature", () => {
  const bookStudio = readFileSync(new URL("../components/BookStudio.tsx", import.meta.url), "utf8");
  const start = bookStudio.indexOf("const updateBook");
  assert.ok(start >= 0, "updateBook must exist");
  const slice = bookStudio.slice(start, bookStudio.indexOf("const renameBook", start));
  assert.match(slice, /\(next: Book\): StudioSaveResult/, "updateBook must be typed to return its save result");
  assert.match(slice, /return result;/, "updateBook must return the persist result; without the return, Cover Studio reads every save as success, including saves storage refused, and the author is told a cover is set when it is not");
  assert.match(slice, /return undefined;/, "updateBook must say so plainly when no save was attempted");
});

test("cover retention: the finished cover is shrunk before it is stored, and the artwork beside it is stored tighter", () => {
  const studio = readFileSync(new URL("../components/CoverStudio.tsx", import.meta.url), "utf8");
  assert.match(studio, /shrinkCoverDataUrl\(composed\)/, "the composed cover must go through the shrink before storage; stored at full canvas size it was the largest field in the book and bypassed the size discipline entirely");
  assert.match(studio, /shrinkArtworkForStorage\(art\)/, "the artwork stored beside a finished cover must use the tighter artwork shrink");
  assert.ok(COVER_ART_STORE_MAX_WIDTH < COVER_UPLOAD_MAX_WIDTH && COVER_ART_STORE_MAX_HEIGHT < COVER_UPLOAD_MAX_HEIGHT, "the stored artwork bounds must be tighter than the cover bounds");
  assert.deepEqual(
    coverUploadTargetSize(1600, 2560, COVER_ART_STORE_MAX_WIDTH, COVER_ART_STORE_MAX_HEIGHT),
    { width: COVER_ART_STORE_MAX_WIDTH, height: COVER_ART_STORE_MAX_HEIGHT },
    "a full-canvas picture fitted to the artwork bounds keeps the cover aspect",
  );
});

// A storage model that caps the TOTAL of every stored value, the way a
// browser caps an origin, instead of capping each value on its own.
// The cap stands in for a phone browser's roughly 5 MB localStorage
// allowance counted at two bytes per stored character: about 2.6
// million characters across every key the app holds.
function totalQuotaStorage(capChars: number): StudioStorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      let total = value.length;
      for (const [otherKey, otherValue] of map) if (otherKey !== key) total += otherValue.length;
      if (total > capChars) {
        const error = new Error("quota") as Error & { code?: number };
        error.name = "QuotaExceededError";
        error.code = 22;
        throw error;
      }
      map.set(key, value);
    },
    removeItem: (key) => { map.delete(key); },
  };
}

function bookWithCoverFields(coverChars: number, artChars: number): Book {
  const book = structuredClone(sampleBooks[0]);
  book.coverImageUrl = `data:image/jpeg;base64,${"A".repeat(coverChars)}`;
  book.coverArtUrl = `data:image/jpeg;base64,${"A".repeat(artChars)}`;
  return book;
}

test("cover retention: two covered books fit a phone-sized store at the fixed sizes and not at the old sizes", () => {
  const cap = 2_621_440;
  // The shapes are the measured sizes of one real photograph carried
  // through each route: the finished cover at full canvas size was
  // about 940,000 characters and the artwork beside it about 594,000;
  // after this fix the finished cover is stored shrunk (about
  // 594,000) and the artwork tighter still (about 410,000).
  const oldShape = [bookWithCoverFields(940_000, 594_000), bookWithCoverFields(940_000, 594_000)];
  const oldResult = saveStudioState(totalQuotaStorage(cap), oldShape, []);
  assert.equal(oldResult.ok, false, "at the old sizes the library save itself is refused, so no cover in it can be retained");
  if (!oldResult.ok) assert.equal(oldResult.reason, "quota");

  const fixedStorage = totalQuotaStorage(cap);
  const fixedShape = [bookWithCoverFields(594_000, 410_000), bookWithCoverFields(594_000, 410_000)];
  const fixedResult = saveStudioState(fixedStorage, fixedShape, []);
  assert.deepEqual(fixedResult, { ok: true }, "at the fixed sizes the same library must land");
  const loaded = loadStudioState(fixedStorage);
  assert.equal(loaded.status, "loaded");
  if (loaded.status === "loaded") {
    assert.equal(loaded.books.length, 2);
    for (const [index, book] of loaded.books.entries()) {
      assert.equal(book.coverImageUrl, fixedShape[index].coverImageUrl, "the finished cover must still be on the book after a reload");
      assert.equal(book.coverArtUrl, fixedShape[index].coverArtUrl, "the artwork must still be on the book after a reload");
    }
  }
});
