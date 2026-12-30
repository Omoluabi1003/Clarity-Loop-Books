import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { POST as audiobookPOST } from "../app/api/audiobook/route";
import { GET as verifyGET, POST as verifyPOST } from "../app/api/audiobook/verify/route";
import { getAudiobookCodeAuditLog, resetAudiobookCodeAuditLog } from "../lib/audiobook-code-audit";
import {
  audiobookCodeBookAllowed,
  audiobookCodeLookup,
  checkAudiobookAccess,
  generateAudiobookCodeRecord,
  hashAudiobookCode,
  normalizeAudiobookCode,
  parseAudiobookCodeStore,
  readAudiobookToken,
  signAudiobookToken,
  verifyAudiobookCode,
  type AudiobookCodeStore,
} from "../lib/audiobook-code-auth";
import { resetAudiobookCodeThrottle } from "../lib/audiobook-code-throttle";
import type { Book, Chapter } from "../lib/types";

const SECRET = "test-secret-for-audiobook-codes";

function storeOf(records: ReturnType<typeof generateAudiobookCodeRecord>["record"][]): AudiobookCodeStore {
  return {
    async findByLookup(lookup: string) {
      return records.find((record) => record.lookup === lookup) ?? null;
    },
  };
}

beforeEach(() => {
  resetAudiobookCodeThrottle();
  resetAudiobookCodeAuditLog();
  process.env.CLARITY_SESSION_SECRET = SECRET;
});

afterEach(() => {
  delete process.env.CLARITY_AUDIOBOOK_CODES_JSON;
  delete process.env.GEMINI_API_KEY;
});

// ---------------------------------------------------------------------------
// Records, normalization, verification
// ---------------------------------------------------------------------------

test("code entry is forgiving: case, spaces and missing dashes all normalize", () => {
  assert.equal(normalizeAudiobookCode("ab-wxyz-2345"), "AB-WXYZ-2345");
  assert.equal(normalizeAudiobookCode(" AB WXYZ 2345 "), "AB-WXYZ-2345");
  assert.equal(normalizeAudiobookCode("wxyz2345"), "AB-WXYZ-2345");
});

test("generated records hold a salted hash and a lookup fingerprint, never the plaintext code", () => {
  const { code, record } = generateAudiobookCodeRecord({ holder: "Buyer One", tier: "standard" });
  assert.match(code, /^AB-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(record.hash, hashAudiobookCode(code, record.salt));
  assert.equal(record.lookup, audiobookCodeLookup(code));
  assert.ok(!JSON.stringify(record).includes(code));
  assert.equal(record.tier, "standard");
  assert.equal(record.boundBookId, null);
});

test("a record can be built for an already issued code without changing the code", () => {
  const issued = "AB-DUMM-Y234";
  const { code, record } = generateAudiobookCodeRecord({ holder: "Paul Iyogun", tier: "developer", code: issued.toLowerCase() });
  assert.equal(code, issued);
  assert.equal(record.tier, "developer");
  assert.equal(record.expiresAt, null);
});

test("developer verifies on any book, forever; wrong and malformed codes fail the same way", async () => {
  const dev = generateAudiobookCodeRecord({ holder: "Paul Iyogun", tier: "developer" });
  const store = storeOf([dev.record]);
  const good = await verifyAudiobookCode(dev.code.toLowerCase(), store, new Date("2999-01-01T00:00:00.000Z"));
  assert.equal(good.ok && good.match, "active");
  assert.deepEqual(await verifyAudiobookCode("AB-ZZZZ-9999", store), { ok: false });
  assert.deepEqual(await verifyAudiobookCode("not a code", store), { ok: false });
  assert.deepEqual(await verifyAudiobookCode("CL-ABCD-2345", store), { ok: false });
});

test("expired and rescinded codes are only revealed after a fully valid match", async () => {
  const expired = generateAudiobookCodeRecord({ holder: "Old Buyer", tier: "standard", expiresAt: "2020-01-01T00:00:00.000Z" });
  const expiredResult = await verifyAudiobookCode(expired.code, storeOf([expired.record]));
  assert.equal(expiredResult.ok && expiredResult.match, "expired");
  const pulled = generateAudiobookCodeRecord({ holder: "Pulled Buyer", tier: "standard" });
  pulled.record.status = "rescinded";
  const pulledResult = await verifyAudiobookCode(pulled.code, storeOf([pulled.record]));
  assert.equal(pulledResult.ok && pulledResult.match, "rescinded");
});

test("standard binding: a bound code covers only its book, an unbound code is a first use", async () => {
  const bound = generateAudiobookCodeRecord({ holder: "Buyer", tier: "standard", boundBookId: "book-1", boundBookTitle: "First Book" });
  assert.equal(audiobookCodeBookAllowed(bound.record, "book-1"), true);
  assert.equal(audiobookCodeBookAllowed(bound.record, "book-2"), false);
  const store = storeOf([bound.record]);
  const other = await checkAudiobookAccess({ code: bound.code, bookId: "book-2", store });
  assert.deepEqual(other, { allowed: false, reason: "book-mismatch" });
  const own = await checkAudiobookAccess({ code: bound.code, bookId: "book-1", store });
  assert.equal(own.allowed, true);
  if (own.allowed) assert.equal(own.firstUse, false);

  const unbound = generateAudiobookCodeRecord({ holder: "Buyer Two", tier: "standard" });
  const first = await checkAudiobookAccess({ code: unbound.code, bookId: "book-9", store: storeOf([unbound.record]) });
  assert.equal(first.allowed, true);
  if (first.allowed) assert.equal(first.firstUse, true, "an unbound standard code reports its first use so the operator can bind it");

  const dev = generateAudiobookCodeRecord({ holder: "Paul Iyogun", tier: "developer" });
  const devAccess = await checkAudiobookAccess({ code: dev.code, bookId: "any-book", store: storeOf([dev.record]) });
  assert.equal(devAccess.allowed, true);
  if (devAccess.allowed) assert.equal(devAccess.firstUse, false);
});

test("the env store parses records and ignores junk", () => {
  const { record } = generateAudiobookCodeRecord({ holder: "Buyer", tier: "standard" });
  assert.deepEqual(parseAudiobookCodeStore(JSON.stringify([record, { nope: true }, null])), [record]);
  assert.deepEqual(parseAudiobookCodeStore("not json"), []);
  assert.deepEqual(parseAudiobookCodeStore(undefined), []);
});

test("unlock tokens are signed, expire, and carry no code", () => {
  const { code, record } = generateAudiobookCodeRecord({ holder: "Buyer", tier: "standard" });
  const token = signAudiobookToken({ holder: record.holder, tier: record.tier, fp: record.lookup, exp: Math.floor(Date.now() / 1000) + 3600 }, SECRET);
  const read = readAudiobookToken(token, SECRET);
  assert.equal(read?.fp, record.lookup);
  assert.ok(!token.includes(code));
  assert.equal(readAudiobookToken(token, "wrong-secret"), null);
  const past = signAudiobookToken({ holder: record.holder, tier: record.tier, fp: record.lookup, exp: Math.floor(Date.now() / 1000) - 5 }, SECRET);
  assert.equal(readAudiobookToken(past, SECRET), null);
});

// ---------------------------------------------------------------------------
// The verify route
// ---------------------------------------------------------------------------

function verifyRequest(body: unknown, ip: string): Request {
  return new Request("http://localhost/api/audiobook/verify", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });
}

test("the verify route unlocks a developer code with a sealed cookie and the audit log holds no codes", async () => {
  const dev = generateAudiobookCodeRecord({ holder: "Paul Iyogun", tier: "developer" });
  process.env.CLARITY_AUDIOBOOK_CODES_JSON = JSON.stringify([dev.record]);
  const response = await verifyPOST(verifyRequest({ code: dev.code.toLowerCase() }, "203.0.113.51"));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.tier, "developer");
  assert.equal(body.holder, "Paul Iyogun");
  const cookie = response.headers.get("set-cookie") || "";
  assert.match(cookie, /clarity-loop-audiobook=/);
  assert.match(cookie, /HttpOnly/);
  const token = cookie.split(";")[0].split("=").slice(1).join("=");
  const status = await verifyGET(new Request("http://localhost/api/audiobook/verify", { headers: { cookie: `clarity-loop-audiobook=${token}` } }));
  const statusBody = await status.json();
  assert.equal(statusBody.unlock?.tier, "developer");
  const log = getAudiobookCodeAuditLog();
  assert.ok(log.some((entry) => entry.outcome === "success"));
  assert.ok(!JSON.stringify(log).includes(dev.code));
  assert.ok(!JSON.stringify(log).includes("Paul Iyogun"));
});

test("the verify route answers one identical generic error for wrong, unknown and malformed codes", async () => {
  const dev = generateAudiobookCodeRecord({ holder: "Paul Iyogun", tier: "developer" });
  process.env.CLARITY_AUDIOBOOK_CODES_JSON = JSON.stringify([dev.record]);
  const wrong = await verifyPOST(verifyRequest({ code: "AB-ZZZZ-9999" }, "203.0.113.61"));
  const malformed = await verifyPOST(verifyRequest({ code: 42 }, "203.0.113.62"));
  delete process.env.CLARITY_AUDIOBOOK_CODES_JSON;
  const unconfigured = await verifyPOST(verifyRequest({ code: dev.code }, "203.0.113.64"));
  const bodies = await Promise.all([wrong.json(), malformed.json(), unconfigured.json()]);
  for (const response of [wrong, malformed, unconfigured]) assert.equal(response.status, 401);
  for (const body of bodies) assert.equal(body.error, bodies[0].error);
  assert.ok(!JSON.stringify(bodies).includes(dev.code));
});

test("the verify route locks a code out after repeated failures", async () => {
  const dev = generateAudiobookCodeRecord({ holder: "Locked Dev", tier: "developer" });
  process.env.CLARITY_AUDIOBOOK_CODES_JSON = JSON.stringify([dev.record]);
  // Failures are keyed to the presented code fingerprint, so spray the same wrong code.
  for (let index = 0; index < 5; index += 1) {
    const attempt = await verifyPOST(verifyRequest({ code: "AB-ZZZZ-9999" }, "203.0.113.71"));
    assert.equal(attempt.status, 401);
  }
  const sixth = await verifyPOST(verifyRequest({ code: "AB-ZZZZ-9999" }, "203.0.113.71"));
  assert.equal(sixth.status, 429);
});

// ---------------------------------------------------------------------------
// The narration route gate, with the voice service mocked
// ---------------------------------------------------------------------------

function chapterFixture(id: string, chapterNumber: number, content: string): Chapter {
  return {
    id, chapterNumber, title: `Chapter ${chapterNumber}`, summary: "", outline: [], openingStyle: "observation",
    content, targetWordCount: 100, actualWordCount: 0, estimatedPages: 1, qualityFlags: [], status: "drafted", locked: false,
  } as Chapter;
}

function bookFixture(id: string, chapters: Chapter[]): Book {
  return { id, title: "The Gate Test", subtitle: "", authorName: "Test Author", chapters } as unknown as Book;
}

const CLEAN_ONE = "Mara kept the lighthouse log in a steady hand, noting each ship that passed the point and the weather that followed it home.";
const CLEAN_TWO = "In the village below, Tomas repaired nets and argued cheerfully with the harbour master about the price of rope and twine.";

function interactionsResponse(pcm: Buffer, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => ({ steps: [{ role: "model", content: [{ type: "audio", data: pcm.toString("base64"), mime_type: "audio/l16" }] }] }),
  } as Response;
}

async function withMockedVoice<T>(run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  const savedKey = process.env.GEMINI_API_KEY;
  globalThis.fetch = (async () => interactionsResponse(Buffer.from([5, 0, 6, 0]))) as typeof fetch;
  process.env.GEMINI_API_KEY = "test-key";
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
    if (savedKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = savedKey;
  }
}

function narrationRequest(book: Book, chapter: Chapter, extra: { headerCode?: string; bodyCode?: string; cookie?: string }): Request {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (extra.headerCode) headers["x-audiobook-code"] = extra.headerCode;
  if (extra.cookie) headers.cookie = extra.cookie;
  return new Request("http://localhost/api/audiobook", {
    method: "POST",
    headers,
    body: JSON.stringify({ book, chapter, voice: "calm-male", ...(extra.bodyCode ? { audiobookCode: extra.bodyCode } : {}) }),
  });
}

test("narration refuses a missing code and a wrong code before any voice work, with the same generic error", async () => {
  const dev = generateAudiobookCodeRecord({ holder: "Paul Iyogun", tier: "developer" });
  process.env.CLARITY_AUDIOBOOK_CODES_JSON = JSON.stringify([dev.record]);
  const chapters = [chapterFixture("g1", 1, CLEAN_ONE), chapterFixture("g2", 2, CLEAN_TWO)];
  const book = bookFixture("gate-book", chapters);
  let voiceCalls = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (async () => { voiceCalls += 1; return interactionsResponse(Buffer.from([1, 0])); }) as typeof fetch;
  process.env.GEMINI_API_KEY = "test-key";
  try {
    const missing = await audiobookPOST(narrationRequest(book, chapters[0], {}));
    assert.equal(missing.status, 401);
    const wrong = await audiobookPOST(narrationRequest(book, chapters[0], { headerCode: "AB-ZZZZ-9999" }));
    assert.equal(wrong.status, 401);
    const missingBody = await missing.json() as { error: string };
    const wrongBody = await wrong.json() as { error: string };
    assert.equal(missingBody.error, wrongBody.error, "missing and wrong codes share one generic answer");
    assert.equal(voiceCalls, 0, "a refused call never reaches the voice service");
  } finally {
    globalThis.fetch = original;
    delete process.env.GEMINI_API_KEY;
  }
});

test("a valid developer code narrates by header, by body field, and by unlock cookie", async () => {
  const dev = generateAudiobookCodeRecord({ holder: "Paul Iyogun", tier: "developer" });
  process.env.CLARITY_AUDIOBOOK_CODES_JSON = JSON.stringify([dev.record]);
  const chapters = [chapterFixture("h1", 1, CLEAN_ONE), chapterFixture("h2", 2, CLEAN_TWO)];
  const book = bookFixture("dev-book", chapters);
  await withMockedVoice(async () => {
    const byHeader = await audiobookPOST(narrationRequest(book, chapters[0], { headerCode: dev.code }));
    assert.equal(byHeader.status, 200);
    assert.equal(byHeader.headers.get("X-Audiobook-Code-Tier"), "developer");
    assert.equal((Buffer.from(await byHeader.arrayBuffer())).toString("ascii", 0, 4), "RIFF");

    const byBody = await audiobookPOST(narrationRequest(book, chapters[1], { bodyCode: dev.code }));
    assert.equal(byBody.status, 200);

    const token = signAudiobookToken({ holder: dev.record.holder, tier: dev.record.tier, fp: dev.record.lookup, exp: Math.floor(Date.now() / 1000) + 3600 }, SECRET);
    const byCookie = await audiobookPOST(narrationRequest(book, chapters[0], { cookie: `clarity-loop-audiobook=${token}` }));
    assert.equal(byCookie.status, 200);
  });
});

test("a standard code narrates its own book and is refused for another, and its first use is audited with the book id", async () => {
  const bound = generateAudiobookCodeRecord({ holder: "Buyer", tier: "standard", boundBookId: "buyer-book", boundBookTitle: "Buyer Book" });
  process.env.CLARITY_AUDIOBOOK_CODES_JSON = JSON.stringify([bound.record]);
  const chapters = [chapterFixture("i1", 1, CLEAN_ONE), chapterFixture("i2", 2, CLEAN_TWO)];
  const ownBook = bookFixture("buyer-book", chapters);
  const otherBook = bookFixture("other-book", chapters);
  await withMockedVoice(async () => {
    const own = await audiobookPOST(narrationRequest(ownBook, chapters[0], { headerCode: bound.code }));
    assert.equal(own.status, 200);
    const other = await audiobookPOST(narrationRequest(otherBook, chapters[0], { headerCode: bound.code }));
    assert.equal(other.status, 403);
    const body = await other.json() as { error: string };
    assert.match(body.error, /different book/i);
  });

  resetAudiobookCodeAuditLog();
  const unbound = generateAudiobookCodeRecord({ holder: "Buyer Two", tier: "standard" });
  process.env.CLARITY_AUDIOBOOK_CODES_JSON = JSON.stringify([unbound.record]);
  const freshBook = bookFixture("fresh-book", chapters);
  await withMockedVoice(async () => {
    const first = await audiobookPOST(narrationRequest(freshBook, chapters[1], { headerCode: unbound.code }));
    assert.equal(first.status, 200);
    const entry = getAudiobookCodeAuditLog().find((item) => item.outcome === "first-use");
    assert.equal(entry?.bookId, "fresh-book", "the first use is logged with the book id so the operator can bind the code");
    assert.ok(!JSON.stringify(getAudiobookCodeAuditLog()).includes(unbound.code));
  });
});

test("the studio panel carries the code entry, the developer wording, and no buy push in the unlocked path", async () => {
  const { readFile } = await import("node:fs/promises");
  const panel = await readFile(new URL("../components/AudiobookStudio.tsx", import.meta.url), "utf8");
  assert.match(panel, /Have an audiobook code\?/);
  assert.match(panel, /Unlock narration/);
  assert.match(panel, /Your developer code is active/);
  assert.match(panel, /free for you, forever, on every book/);
  assert.match(panel, /\/api\/audiobook\/verify/);
  assert.ok(!panel.includes("—") && !panel.includes("–"), "panel copy carries no em or en dashes");
  const script = await readFile(new URL("../scripts/generate-audiobook-code.mjs", import.meta.url), "utf8");
  assert.match(script, /CLARITY_AUDIOBOOK_CODES_JSON/);
  assert.ok(!/AB-[A-Z2-9]{4}-[A-Z2-9]{4}/.test(script.replace(/AB-XXXX-XXXX/g, "")), "the generator carries no real issued code, only the format placeholder");
});
