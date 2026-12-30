import assert from "node:assert/strict";
import test from "node:test";
import { POST as audiobookPOST } from "../app/api/audiobook/route";
import {
  AUDIOBOOK_MODELS,
  AUDIOBOOK_SAMPLE_RATE,
  chunkNarrationText,
  estimateAudioSeconds,
  extractGenerateContentAudio,
  extractInteractionsAudio,
  narrateChapterAudio,
  pcmToWav,
  splitSentences,
  wavToPcm,
} from "../lib/audiobook";
import { AUDIOBOOK_VOICES, audiobookFilename, getAudiobookVoice } from "../lib/audiobook-voices";
import { generateAudiobookCodeRecord } from "../lib/audiobook-code-auth";
import type { Book, Chapter } from "../lib/types";

// ---------------------------------------------------------------------------
// Chunking
// ---------------------------------------------------------------------------

test("chunkNarrationText keeps short text in one chunk", () => {
  const chunks = chunkNarrationText("One short sentence. And another one here.");
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0], "One short sentence. And another one here.");
});

test("chunkNarrationText splits at sentence boundaries and loses no words", () => {
  const sentences = Array.from({ length: 40 }, (_, index) => `Sentence number ${index + 1} carries its own complete thought for the reader.`);
  const text = sentences.join(" ");
  const chunks = chunkNarrationText(text, 400);
  assert.ok(chunks.length > 3, "a long chapter becomes several chunks");
  for (const chunk of chunks) assert.ok(chunk.length <= 400, `chunk stays within the limit: ${chunk.length}`);
  assert.equal(chunks.join(" "), text, "joining the chunks returns the original text word for word");
  for (const chunk of chunks) assert.match(chunk, /[.!?]$/, "every chunk ends at a sentence boundary");
});

test("chunkNarrationText splits a single over-long sentence at word boundaries", () => {
  const text = Array.from({ length: 120 }, (_, index) => `word${index}`).join(" ") + ".";
  const chunks = chunkNarrationText(text, 200);
  assert.ok(chunks.length > 2);
  for (const chunk of chunks) assert.ok(chunk.length <= 200);
  assert.equal(chunks.join(" "), text);
});

test("splitSentences handles question and exclamation endings", () => {
  assert.deepEqual(splitSentences("Is this clear? Yes it is! Good."), ["Is this clear?", "Yes it is!", "Good."]);
  assert.deepEqual(splitSentences("   "), []);
});

// ---------------------------------------------------------------------------
// WAV wrapping
// ---------------------------------------------------------------------------

test("pcmToWav writes a valid 24kHz mono 16 bit WAV header", () => {
  const pcm = Buffer.alloc(4800, 7); // 0.1 seconds of audio
  const wav = pcmToWav(pcm);
  assert.equal(wav.length, 44 + pcm.length);
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.readUInt32LE(4), 36 + pcm.length);
  assert.equal(wav.toString("ascii", 8, 12), "WAVE");
  assert.equal(wav.readUInt16LE(20), 1, "PCM format");
  assert.equal(wav.readUInt16LE(22), 1, "mono");
  assert.equal(wav.readUInt32LE(24), AUDIOBOOK_SAMPLE_RATE);
  assert.equal(wav.readUInt32LE(28), AUDIOBOOK_SAMPLE_RATE * 2, "byte rate");
  assert.equal(wav.readUInt16LE(34), 16, "bits per sample");
  assert.equal(wav.toString("ascii", 36, 40), "data");
  assert.equal(wav.readUInt32LE(40), pcm.length);
  assert.ok(wav.subarray(44).equals(pcm), "the PCM payload follows the header untouched");
  assert.ok(wavToPcm(wav).equals(pcm), "wavToPcm round trips the payload");
  assert.equal(estimateAudioSeconds(pcm.length), 0.1);
});

// ---------------------------------------------------------------------------
// Voices and file names
// ---------------------------------------------------------------------------

const VERIFIED_VOICE_NAMES = new Set(["Kore", "Zephyr", "Puck", "Charon", "Aoede", "Leda", "Orus", "Callirrhoe"]);

test("audiobook voices use plain labels mapped to verified Gemini voice names", () => {
  assert.ok(AUDIOBOOK_VOICES.length >= 4);
  const ids = new Set<string>();
  for (const voice of AUDIOBOOK_VOICES) {
    assert.ok(VERIFIED_VOICE_NAMES.has(voice.voiceName), `${voice.label} maps to a verified voice: ${voice.voiceName}`);
    assert.ok(!ids.has(voice.id), "voice ids are unique");
    ids.add(voice.id);
    assert.ok(voice.label.length > 2 && voice.description.length > 10);
  }
  assert.equal(getAudiobookVoice("deep-male").voiceName, "Orus");
  assert.equal(getAudiobookVoice("not-a-voice").id, AUDIOBOOK_VOICES[0].id, "an unknown id falls back to the default voice");
  assert.equal(getAudiobookVoice(undefined).id, AUDIOBOOK_VOICES[0].id);
});

test("audiobookFilename carries the book title and chapter number", () => {
  assert.equal(audiobookFilename("My Test Book", 3, "The First Step"), "my-test-book-chapter-03-the-first-step.wav");
  assert.equal(audiobookFilename("My Test Book", 12, ""), "my-test-book-chapter-12.wav");
});

test("the model chain leads with the current Interactions API models", () => {
  assert.equal(AUDIOBOOK_MODELS[0].model, "gemini-3.8-flash-tts");
  assert.equal(AUDIOBOOK_MODELS[0].api, "interactions");
  assert.equal(AUDIOBOOK_MODELS[1].model, "gemini-3.8-flash-lite-tts");
  assert.ok(AUDIOBOOK_MODELS.slice(2).every((entry) => entry.api === "generateContent"));
});

// ---------------------------------------------------------------------------
// Response extraction and the narration engine, with a mocked fetch
// ---------------------------------------------------------------------------

function interactionsResponse(pcm: Buffer, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => ({ steps: [{ role: "model", content: [{ type: "audio", data: pcm.toString("base64"), mime_type: "audio/l16" }] }] }),
  } as Response;
}

test("extractInteractionsAudio reads base64 PCM out of the steps shape", () => {
  const pcm = Buffer.from([1, 2, 3, 4, 5, 6]);
  const part = extractInteractionsAudio({ steps: [{ content: [{ type: "text", text: "ignored" }, { type: "audio", data: pcm.toString("base64"), mime_type: "audio/l16" }] }] });
  assert.ok(part?.pcm.equals(pcm));
  assert.equal(extractInteractionsAudio({ steps: [{ content: [{ type: "text", text: "no audio" }] }] }), null);
  assert.equal(extractInteractionsAudio({ candidates: [] }), null);
});

test("extractGenerateContentAudio reads the legacy inlineData shape", () => {
  const pcm = Buffer.from([9, 8, 7, 6]);
  const part = extractGenerateContentAudio({ candidates: [{ content: { parts: [{ inlineData: { data: pcm.toString("base64"), mimeType: "audio/L16;codec=pcm;rate=24000" } }] } }] });
  assert.ok(part?.pcm.equals(pcm));
  assert.equal(extractGenerateContentAudio({ steps: [] }), null);
});

test("narrateChapterAudio joins chunk PCM in order and wraps it as WAV", async () => {
  const seen: Array<{ url: string; voice: string; text: string }> = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { model: string; input: Array<{ content: Array<{ text: string }> }>; generation_config: { speech_config: Array<{ voice: string }> } };
    seen.push({ url, voice: body.generation_config.speech_config[0].voice, text: body.input[0].content[0].text });
    // One byte pair per chunk, valued by call order, proves join order.
    return interactionsResponse(Buffer.from([seen.length, 0]));
  }) as typeof fetch;
  const text = Array.from({ length: 12 }, (_, index) => `Chunk check sentence ${index + 1} is here to be read aloud.`).join(" ");
  const result = await narrateChapterAudio(text, { apiKey: "test-key", fetchFn, maxCharsPerChunk: 200, voiceId: "deep-male" });
  assert.ok(result);
  assert.equal(result.source, "gemini-tts");
  assert.equal(result.model, "gemini-3.8-flash-tts");
  assert.equal(result.voice.voiceName, "Orus");
  assert.ok(seen.length > 1, "the chapter was narrated in more than one chunk");
  assert.ok(seen.every((call) => call.url.endsWith("/v1beta/interactions")));
  assert.ok(seen.every((call) => call.voice === "Orus"));
  assert.equal(seen.map((call) => call.text).join(" "), text, "chunks were sent in reading order");
  assert.equal(result.wav.toString("ascii", 0, 4), "RIFF");
  const payload = result.wav.subarray(44);
  assert.equal(payload.length, seen.length * 2);
  for (let index = 0; index < seen.length; index += 1) assert.equal(payload[index * 2], index + 1, "PCM chunks are joined in order");
});

test("narrateChapterAudio falls back to the lite model, then reports null honestly", async () => {
  let calls = 0;
  const recoveringFetch = (async () => {
    calls += 1;
    return calls === 1 ? interactionsResponse(Buffer.alloc(0), 503) : interactionsResponse(Buffer.from([1, 0]));
  }) as typeof fetch;
  const recovered = await narrateChapterAudio("A short chapter opening line.", { apiKey: "test-key", fetchFn: recoveringFetch });
  assert.equal(recovered?.model, "gemini-3.8-flash-lite-tts");

  const failingFetch = (async () => interactionsResponse(Buffer.alloc(0), 500)) as typeof fetch;
  assert.equal(await narrateChapterAudio("A short chapter opening line.", { apiKey: "test-key", fetchFn: failingFetch }), null);
  const throwingFetch = (async () => { throw new Error("network down"); }) as typeof fetch;
  assert.equal(await narrateChapterAudio("A short chapter opening line.", { apiKey: "test-key", fetchFn: throwingFetch }), null);

  const saved = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    assert.equal(await narrateChapterAudio("A short chapter opening line."), null, "no key means no narration, never fake audio");
  } finally {
    if (saved !== undefined) process.env.GEMINI_API_KEY = saved;
  }
});

// ---------------------------------------------------------------------------
// The route, with global fetch mocked
// ---------------------------------------------------------------------------

function chapterFixture(id: string, chapterNumber: number, content: string): Chapter {
  return {
    id, chapterNumber, title: `Chapter ${chapterNumber}`, summary: "", outline: [], openingStyle: "observation",
    content, targetWordCount: 100, actualWordCount: 0, estimatedPages: 1, qualityFlags: [], status: "drafted", locked: false,
  } as Chapter;
}

function bookFixture(chapters: Chapter[]): Book {
  return {
    id: "audiobook-book", title: "The Audiobook Test", subtitle: "", authorName: "Test Author",
    chapters,
  } as unknown as Book;
}

const CLEAN_ONE = "Mara kept the lighthouse log in a steady hand, noting each ship that passed the point and the weather that followed it home.";
const CLEAN_TWO = "In the village below, Tomas repaired nets and argued cheerfully with the harbour master about the price of rope and twine.";

const DEV_ISSUE = generateAudiobookCodeRecord({ holder: "Test Author", tier: "developer" });
process.env.CLARITY_AUDIOBOOK_CODES_JSON = JSON.stringify([DEV_ISSUE.record]);

function audiobookRequest(book: Book, chapter: Chapter, code: string | null = DEV_ISSUE.code): Request {
  return new Request("http://localhost/api/audiobook", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(code ? { "x-audiobook-code": code } : {}) },
    body: JSON.stringify({ book, chapter, voice: "calm-male" }),
  });
}

async function withFetch<T>(fetchImpl: typeof fetch, run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

async function withApiKey<T>(key: string | undefined, run: () => Promise<T>): Promise<T> {
  const saved = process.env.GEMINI_API_KEY;
  if (key === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = key;
  try {
    return await run();
  } finally {
    if (saved === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = saved;
  }
}

test("audiobook route returns a WAV file with an honest source header", async () => {
  const chapters = [chapterFixture("a1", 1, CLEAN_ONE), chapterFixture("a2", 2, CLEAN_TWO)];
  const book = bookFixture(chapters);
  await withApiKey("test-key", () => withFetch((async () => interactionsResponse(Buffer.from([5, 0, 6, 0]))) as typeof fetch, async () => {
    const response = await audiobookPOST(audiobookRequest(book, chapters[0]));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Content-Type"), "audio/wav");
    assert.equal(response.headers.get("X-Audiobook-Source"), "gemini-tts");
    assert.equal(response.headers.get("X-Audiobook-Voice"), "Calm Male");
    assert.match(response.headers.get("Content-Disposition") || "", /the-audiobook-test-chapter-01-chapter-1\.wav/);
    const body = Buffer.from(await response.arrayBuffer());
    assert.equal(body.toString("ascii", 0, 4), "RIFF");
    assert.equal(body.length, 44 + 4);
  }));
});

test("audiobook route answers unavailable with no key and when the API fails", async () => {
  const chapters = [chapterFixture("b1", 1, CLEAN_ONE), chapterFixture("b2", 2, CLEAN_TWO)];
  const book = bookFixture(chapters);
  await withApiKey(undefined, () => withFetch((async () => interactionsResponse(Buffer.from([1, 0]))) as typeof fetch, async () => {
    const response = await audiobookPOST(audiobookRequest(book, chapters[0]));
    assert.equal(response.status, 503);
    const body = await response.json() as { error: string; source: string };
    assert.equal(body.source, "unavailable");
    assert.match(body.error, /not available/i);
  }));
  await withApiKey("test-key", () => withFetch((async () => interactionsResponse(Buffer.alloc(0), 500)) as typeof fetch, async () => {
    const response = await audiobookPOST(audiobookRequest(book, chapters[1]));
    assert.equal(response.status, 503);
    const body = await response.json() as { source: string };
    assert.equal(body.source, "unavailable");
  }));
});

test("audiobook route refuses a chapter the originality shield flags, before any narration call", async () => {
  const shared = "the harbour bell rang over the water while the fishermen mended their nets together at dawn";
  const chapters = [
    chapterFixture("c1", 1, `${CLEAN_ONE}\n\nOn the last morning of the season, ${shared}, and Mara wrote the sound down twice so she would not forget it.`),
    chapterFixture("c2", 2, `${CLEAN_TWO}\n\nTomas heard it too: ${shared}, clear across the yard, and he marked the hour in his ledger beside a debt forgiven.`),
  ];
  const book = bookFixture(chapters);
  let fetchCalls = 0;
  await withApiKey("test-key", () => withFetch((async () => { fetchCalls += 1; return interactionsResponse(Buffer.from([1, 0])); }) as typeof fetch, async () => {
    const response = await audiobookPOST(audiobookRequest(book, chapters[0]));
    assert.equal(response.status, 409);
    const body = await response.json() as { error: string; source: string };
    assert.equal(body.source, "unavailable");
    assert.match(body.error, /cannot be narrated yet/i);
    assert.equal(fetchCalls, 0, "a flagged chapter never reaches the voice service");
  }));
});

test("the audiobook panel shows the set price, the buy link, and the Audible honesty note", async () => {
  const { readFile } = await import("node:fs/promises");
  const panel = await readFile(new URL("../components/AudiobookStudio.tsx", import.meta.url), "utf8");
  assert.match(panel, /\$299 per book, up to 100,000 words/);
  assert.match(panel, /https:\/\/buy\.stripe\.com\/9B66oJ1lf2z69T92dh3gk04/);
  assert.match(panel, /Audible and ACX do not accept AI narration unless they authorise it/);
  assert.ok(!panel.includes("—") && !panel.includes("–"), "panel copy carries no em or en dashes");
});

test("audiobook route rejects an empty chapter and a malformed body", async () => {
  const empty = chapterFixture("d1", 1, "   ");
  const book = bookFixture([empty]);
  const emptyResponse = await audiobookPOST(audiobookRequest(book, empty));
  assert.equal(emptyResponse.status, 400);
  const badResponse = await audiobookPOST(new Request("http://localhost/api/audiobook", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ book: { title: "No chapters here" } }),
  }));
  assert.equal(badResponse.status, 400);
});
