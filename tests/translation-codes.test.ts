import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { POST as chapterPOST } from "../app/api/translation/chapter/route";
import { GET as verifyGET, POST as verifyPOST } from "../app/api/translation/verify/route";
import { getTranslationCodeAuditLog, resetTranslationCodeAuditLog } from "../lib/translation-code-audit";
import {
  checkTranslationAccess,
  generateTranslationCodeRecord,
  hashTranslationCode,
  normalizeTranslationCode,
  parseTranslationCodeStore,
  readTranslationToken,
  signTranslationToken,
  translationCodeLookup,
  translationCodeScopeAllowed,
  verifyTranslationCode,
  type TranslationCodeStore,
} from "../lib/translation-code-auth";
import { resetTranslationCodeThrottle } from "../lib/translation-code-throttle";
import { translateChapterFields } from "../lib/translation";
import type { BrainGenerateFn } from "../lib/brain";
import type { Book, Chapter } from "../lib/types";

const SECRET = "test-secret-for-translation-codes";

function storeOf(records: ReturnType<typeof generateTranslationCodeRecord>["record"][]): TranslationCodeStore {
  return {
    async findByLookup(lookup: string) {
      return records.find((record) => record.lookup === lookup) ?? null;
    },
  };
}

beforeEach(() => {
  resetTranslationCodeThrottle();
  resetTranslationCodeAuditLog();
  process.env.CLARITY_SESSION_SECRET = SECRET;
});

afterEach(() => {
  delete process.env.CLARITY_TRANSLATION_CODES_JSON;
  delete process.env.GEMINI_API_KEY;
});

// ---------------------------------------------------------------------------
// Records, normalization, verification
// ---------------------------------------------------------------------------

test("code entry is forgiving: case, spaces and missing dashes all normalize", () => {
  assert.equal(normalizeTranslationCode("tr-wxyz-2345"), "TR-WXYZ-2345");
  assert.equal(normalizeTranslationCode(" TR WXYZ 2345 "), "TR-WXYZ-2345");
  assert.equal(normalizeTranslationCode("wxyz2345"), "TR-WXYZ-2345");
});

test("generated records hold a salted hash and a lookup fingerprint, never the plaintext code", () => {
  const { code, record } = generateTranslationCodeRecord({ holder: "Buyer One", tier: "standard" });
  assert.match(code, /^TR-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(record.hash, hashTranslationCode(code, record.salt));
  assert.equal(record.lookup, translationCodeLookup(code));
  assert.ok(!JSON.stringify(record).includes(code));
  assert.equal(record.tier, "standard");
  assert.equal(record.boundBookId, null);
  assert.equal(record.boundLanguage, null);
});

test("developer verifies on any book and language, forever; wrong and malformed codes fail the same way", async () => {
  const dev = generateTranslationCodeRecord({ holder: "Paul Iyogun", tier: "developer" });
  const store = storeOf([dev.record]);
  const good = await verifyTranslationCode(dev.code.toLowerCase(), store, new Date("2999-01-01T00:00:00.000Z"));
  assert.equal(good.ok && good.match, "active");
  assert.deepEqual(await verifyTranslationCode("TR-ZZZZ-9999", store), { ok: false });
  assert.deepEqual(await verifyTranslationCode("not a code", store), { ok: false });
  assert.deepEqual(await verifyTranslationCode("AB-ABCD-2345", store), { ok: false });
});

test("expired and rescinded codes are only revealed after a fully valid match", async () => {
  const expired = generateTranslationCodeRecord({ holder: "Old Buyer", tier: "standard", expiresAt: "2020-01-01T00:00:00.000Z" });
  const expiredResult = await verifyTranslationCode(expired.code, storeOf([expired.record]));
  assert.equal(expiredResult.ok && expiredResult.match, "expired");
  const pulled = generateTranslationCodeRecord({ holder: "Pulled Buyer", tier: "standard" });
  pulled.record.status = "rescinded";
  const pulledResult = await verifyTranslationCode(pulled.code, storeOf([pulled.record]));
  assert.equal(pulledResult.ok && pulledResult.match, "rescinded");
});

test("standard binding: a bound code covers only its book and its language, an unbound code is a first use", async () => {
  const bound = generateTranslationCodeRecord({ holder: "Buyer", tier: "standard", boundBookId: "book-1", boundBookTitle: "First Book", boundLanguage: "fr", boundLanguageName: "French" });
  assert.equal(translationCodeScopeAllowed(bound.record, "book-1", "fr"), true);
  assert.equal(translationCodeScopeAllowed(bound.record, "book-2", "fr"), false);
  assert.equal(translationCodeScopeAllowed(bound.record, "book-1", "es"), false);
  const store = storeOf([bound.record]);
  const otherBook = await checkTranslationAccess({ code: bound.code, bookId: "book-2", targetLanguage: "fr", store });
  assert.deepEqual(otherBook, { allowed: false, reason: "book-mismatch" });
  const otherLanguage = await checkTranslationAccess({ code: bound.code, bookId: "book-1", targetLanguage: "es", store });
  assert.deepEqual(otherLanguage, { allowed: false, reason: "language-mismatch" });
  const own = await checkTranslationAccess({ code: bound.code, bookId: "book-1", targetLanguage: "fr", store });
  assert.equal(own.allowed, true);
  if (own.allowed) assert.equal(own.firstUse, false);

  const unbound = generateTranslationCodeRecord({ holder: "Buyer Two", tier: "standard" });
  const first = await checkTranslationAccess({ code: unbound.code, bookId: "book-9", targetLanguage: "de", store: storeOf([unbound.record]) });
  assert.equal(first.allowed, true);
  if (first.allowed) assert.equal(first.firstUse, true, "an unbound standard code reports its first use so the operator can bind it");

  const dev = generateTranslationCodeRecord({ holder: "Paul Iyogun", tier: "developer" });
  const devAccess = await checkTranslationAccess({ code: dev.code, bookId: "any-book", targetLanguage: "yo", store: storeOf([dev.record]) });
  assert.equal(devAccess.allowed, true);
  if (devAccess.allowed) assert.equal(devAccess.firstUse, false);
});

test("the env store parses records and ignores junk", () => {
  const { record } = generateTranslationCodeRecord({ holder: "Buyer", tier: "standard" });
  assert.deepEqual(parseTranslationCodeStore(JSON.stringify([record, { nope: true }, null])), [record]);
  assert.deepEqual(parseTranslationCodeStore("not json"), []);
  assert.deepEqual(parseTranslationCodeStore(undefined), []);
});

test("unlock tokens are signed, expire, and carry no code", () => {
  const { code, record } = generateTranslationCodeRecord({ holder: "Buyer", tier: "standard" });
  const token = signTranslationToken({ holder: record.holder, tier: record.tier, fp: record.lookup, exp: Math.floor(Date.now() / 1000) + 3600 }, SECRET);
  const read = readTranslationToken(token, SECRET);
  assert.equal(read?.fp, record.lookup);
  assert.ok(!token.includes(code));
  assert.equal(readTranslationToken(token, "wrong-secret"), null);
  const past = signTranslationToken({ holder: record.holder, tier: record.tier, fp: record.lookup, exp: Math.floor(Date.now() / 1000) - 5 }, SECRET);
  assert.equal(readTranslationToken(past, SECRET), null);
});

// ---------------------------------------------------------------------------
// The verify route
// ---------------------------------------------------------------------------

function verifyRequest(body: unknown, ip: string): Request {
  return new Request("http://localhost/api/translation/verify", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });
}

test("the verify route unlocks a developer code with a sealed cookie and the audit log holds no codes", async () => {
  const dev = generateTranslationCodeRecord({ holder: "Paul Iyogun", tier: "developer" });
  process.env.CLARITY_TRANSLATION_CODES_JSON = JSON.stringify([dev.record]);
  const response = await verifyPOST(verifyRequest({ code: dev.code.toLowerCase() }, "203.0.113.51"));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.tier, "developer");
  assert.equal(body.holder, "Paul Iyogun");
  const cookie = response.headers.get("set-cookie") || "";
  assert.match(cookie, /clarity-loop-translation=/);
  assert.match(cookie, /HttpOnly/);
  const token = cookie.split(";")[0].split("=").slice(1).join("=");
  const status = await verifyGET(new Request("http://localhost/api/translation/verify", { headers: { cookie: `clarity-loop-translation=${token}` } }));
  const statusBody = await status.json();
  assert.equal(statusBody.unlock?.tier, "developer");
  const log = getTranslationCodeAuditLog();
  assert.ok(log.some((entry) => entry.outcome === "success"));
  assert.ok(!JSON.stringify(log).includes(dev.code));
  assert.ok(!JSON.stringify(log).includes("Paul Iyogun"));
});

test("the verify route answers one identical generic error for wrong, unknown and malformed codes", async () => {
  const dev = generateTranslationCodeRecord({ holder: "Paul Iyogun", tier: "developer" });
  process.env.CLARITY_TRANSLATION_CODES_JSON = JSON.stringify([dev.record]);
  const wrong = await verifyPOST(verifyRequest({ code: "TR-ZZZZ-9999" }, "203.0.113.61"));
  const malformed = await verifyPOST(verifyRequest({ code: 42 }, "203.0.113.62"));
  delete process.env.CLARITY_TRANSLATION_CODES_JSON;
  const unconfigured = await verifyPOST(verifyRequest({ code: dev.code }, "203.0.113.64"));
  const bodies = await Promise.all([wrong.json(), malformed.json(), unconfigured.json()]);
  for (const response of [wrong, malformed, unconfigured]) assert.equal(response.status, 401);
  for (const body of bodies) assert.equal(body.error, bodies[0].error);
  assert.ok(!JSON.stringify(bodies).includes(dev.code));
});

test("the verify route locks a code out after repeated failures", async () => {
  const dev = generateTranslationCodeRecord({ holder: "Locked Dev", tier: "developer" });
  process.env.CLARITY_TRANSLATION_CODES_JSON = JSON.stringify([dev.record]);
  for (let index = 0; index < 5; index += 1) {
    const attempt = await verifyPOST(verifyRequest({ code: "TR-ZZZZ-9999" }, "203.0.113.71"));
    assert.equal(attempt.status, 401);
  }
  const sixth = await verifyPOST(verifyRequest({ code: "TR-ZZZZ-9999" }, "203.0.113.71"));
  assert.equal(sixth.status, 429);
});

// ---------------------------------------------------------------------------
// The chapter route gate, with the brain mocked at the fetch layer
// ---------------------------------------------------------------------------

function chapterFixture(id: string, chapterNumber: number, content: string): Chapter {
  return {
    id, chapterNumber, title: `Chapter ${chapterNumber}`, summary: "", outline: [], openingStyle: "observation",
    content, targetWordCount: 100, actualWordCount: 0, estimatedPages: 1, qualityFlags: [], status: "drafted", locked: false,
  } as Chapter;
}

function bookFixture(id: string, chapters: Chapter[]): Book {
  return { id, title: "The Gate Test", subtitle: "", authorName: "Test Author", authorBio: "", language: "en", chapters } as unknown as Book;
}

const CLEAN_ONE = "Mara kept the lighthouse log in a steady hand, noting each ship that passed the point and the weather that followed it home.";
const CLEAN_TWO = "In the village below, Tomas repaired nets and argued cheerfully with the harbour master about the price of rope and twine.";

function geminiResponse(text: string): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }),
  } as Response;
}

async function withMockedBrain<T>(run: (calls: () => number) => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  const savedKey = process.env.GEMINI_API_KEY;
  let calls = 0;
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    calls += 1;
    const body = JSON.parse(init?.body ?? "{}") as { contents?: { parts?: { text?: string }[] }[] };
    const prompt = body.contents?.[0]?.parts?.[0]?.text ?? "";
    const match = /<text>\n([\s\S]*?)\n<\/text>/.exec(prompt);
    const source = match ? match[1] : "";
    return geminiResponse(source.split("\n\n").map((paragraph) => `FR>> ${paragraph}`).join("\n\n"));
  }) as typeof fetch;
  process.env.GEMINI_API_KEY = "test-key";
  try {
    return await run(() => calls);
  } finally {
    globalThis.fetch = original;
    if (savedKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = savedKey;
  }
}

function chapterRequest(book: Book, chapter: Chapter, extra: { headerCode?: string; bodyCode?: string; cookie?: string; targetLanguage?: string }): Request {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (extra.headerCode) headers["x-translation-code"] = extra.headerCode;
  if (extra.cookie) headers.cookie = extra.cookie;
  return new Request("http://localhost/api/translation/chapter", {
    method: "POST",
    headers,
    body: JSON.stringify({ book, chapter, targetLanguage: extra.targetLanguage ?? "fr", ...(extra.bodyCode ? { translationCode: extra.bodyCode } : {}) }),
  });
}

test("the chapter route refuses a missing code and a wrong code before any brain work, with the same generic error", async () => {
  const dev = generateTranslationCodeRecord({ holder: "Paul Iyogun", tier: "developer" });
  process.env.CLARITY_TRANSLATION_CODES_JSON = JSON.stringify([dev.record]);
  const chapters = [chapterFixture("g1", 1, CLEAN_ONE), chapterFixture("g2", 2, CLEAN_TWO)];
  const book = bookFixture("gate-book", chapters);
  await withMockedBrain(async (calls) => {
    const missing = await chapterPOST(chapterRequest(book, chapters[0], {}));
    assert.equal(missing.status, 401);
    const wrong = await chapterPOST(chapterRequest(book, chapters[0], { headerCode: "TR-ZZZZ-9999" }));
    assert.equal(wrong.status, 401);
    const missingBody = await missing.json() as { error: string };
    const wrongBody = await wrong.json() as { error: string };
    assert.equal(missingBody.error, wrongBody.error, "missing and wrong codes share one generic answer");
    assert.equal(calls(), 0, "a refused call never reaches the brain");
  });
});

test("a valid developer code translates by header, by body field, and by unlock cookie", async () => {
  const dev = generateTranslationCodeRecord({ holder: "Paul Iyogun", tier: "developer" });
  process.env.CLARITY_TRANSLATION_CODES_JSON = JSON.stringify([dev.record]);
  const chapters = [chapterFixture("h1", 1, CLEAN_ONE), chapterFixture("h2", 2, CLEAN_TWO)];
  const book = bookFixture("dev-book", chapters);
  await withMockedBrain(async () => {
    const byHeader = await chapterPOST(chapterRequest(book, chapters[0], { headerCode: dev.code }));
    assert.equal(byHeader.status, 200);
    assert.equal(byHeader.headers.get("X-Translation-Code-Tier"), "developer");
    const headerBody = await byHeader.json() as { chapter: { title: string; content: string }; source: string };
    assert.equal(headerBody.source, "gemini");
    assert.equal(headerBody.chapter.content, `FR>> ${CLEAN_ONE}`);
    assert.equal(headerBody.chapter.title, "FR>> Chapter 1");

    const byBody = await chapterPOST(chapterRequest(book, chapters[1], { bodyCode: dev.code }));
    assert.equal(byBody.status, 200);

    const token = signTranslationToken({ holder: dev.record.holder, tier: dev.record.tier, fp: dev.record.lookup, exp: Math.floor(Date.now() / 1000) + 3600 }, SECRET);
    const byCookie = await chapterPOST(chapterRequest(book, chapters[0], { cookie: `clarity-loop-translation=${token}` }));
    assert.equal(byCookie.status, 200);
  });
});

test("a standard code translates its own book and language, is refused for another book or language, and its first use is audited", async () => {
  const bound = generateTranslationCodeRecord({ holder: "Buyer", tier: "standard", boundBookId: "buyer-book", boundBookTitle: "Buyer Book", boundLanguage: "fr", boundLanguageName: "French" });
  process.env.CLARITY_TRANSLATION_CODES_JSON = JSON.stringify([bound.record]);
  const chapters = [chapterFixture("i1", 1, CLEAN_ONE), chapterFixture("i2", 2, CLEAN_TWO)];
  const ownBook = bookFixture("buyer-book", chapters);
  const otherBook = bookFixture("other-book", chapters);
  await withMockedBrain(async () => {
    const own = await chapterPOST(chapterRequest(ownBook, chapters[0], { headerCode: bound.code }));
    assert.equal(own.status, 200);
    const other = await chapterPOST(chapterRequest(otherBook, chapters[0], { headerCode: bound.code }));
    assert.equal(other.status, 403);
    const otherBody = await other.json() as { error: string };
    assert.match(otherBody.error, /different book/i);
    const wrongLanguage = await chapterPOST(chapterRequest(ownBook, chapters[0], { headerCode: bound.code, targetLanguage: "es" }));
    assert.equal(wrongLanguage.status, 403);
    const languageBody = await wrongLanguage.json() as { error: string };
    assert.match(languageBody.error, /different language/i);
  });

  resetTranslationCodeAuditLog();
  const unbound = generateTranslationCodeRecord({ holder: "Buyer Two", tier: "standard" });
  process.env.CLARITY_TRANSLATION_CODES_JSON = JSON.stringify([unbound.record]);
  const freshBook = bookFixture("fresh-book", chapters);
  await withMockedBrain(async () => {
    const first = await chapterPOST(chapterRequest(freshBook, chapters[1], { headerCode: unbound.code }));
    assert.equal(first.status, 200);
    const entry = getTranslationCodeAuditLog().find((item) => item.outcome === "first-use");
    assert.equal(entry?.bookId, "fresh-book", "the first use is logged with the book id so the operator can bind the code");
    assert.equal(entry?.targetLanguage, "fr", "the first use is logged with the language so the operator can bind it");
    assert.ok(!JSON.stringify(getTranslationCodeAuditLog()).includes(unbound.code));
  });
});

test("a failure mid-way keeps the chapters already translated and names the one that failed", async () => {
  const chapters = [chapterFixture("m1", 1, CLEAN_ONE), chapterFixture("m2", 2, "SENTINELFAIL " + CLEAN_TWO), chapterFixture("m3", 3, CLEAN_ONE)];
  const flakyBrain: BrainGenerateFn = async (prompt: string) => {
    if (prompt.includes("SENTINELFAIL")) return null;
    const match = /<text>\n([\s\S]*?)\n<\/text>/.exec(prompt);
    const source = match ? match[1] : "";
    return { text: source.split("\n\n").map((paragraph) => `FR>> ${paragraph}`).join("\n\n"), model: "mock-brain" };
  };
  // The studio loop, in miniature: translate in order, keep what
  // finished, stop and name the failure, then resume past it.
  const parts: Record<string, { title: string; summary: string; content: string }> = {};
  let failedAt = "";
  for (const chapter of chapters) {
    const translated = await translateChapterFields(chapter, "fr", flakyBrain);
    if (!translated) { failedAt = chapter.id; break; }
    parts[chapter.id] = translated;
  }
  assert.equal(failedAt, "m2", "the run stops at the chapter that failed and names it");
  assert.deepEqual(Object.keys(parts), ["m1"], "the finished chapter is kept");
  const resumed = await translateChapterFields(chapters[2], "fr", flakyBrain);
  assert.ok(resumed, "a later chapter can still translate on resume");
  parts[chapters[2].id] = resumed;
  assert.deepEqual(Object.keys(parts).sort(), ["m1", "m3"]);
});
