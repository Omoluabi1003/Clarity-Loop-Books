import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { POST as verifyRoute } from "../app/api/auth/verify/route";
import { GET as sessionRoute } from "../app/api/auth/session/route";
import { getAuthAuditLog, resetAuthAuditLog } from "../lib/auth-audit";
import {
  generateCodeRecord,
  hashCode,
  isPaidTier,
  normalizeAuthorName,
  normalizeCode,
  readSession,
  sessionExpiry,
  signSession,
  verifyAuthorCode,
  type CodeStore,
} from "../lib/code-auth";
import { recordSignInFailure, resetSignInThrottle, signInLocked } from "../lib/code-throttle";
import { isPaidTierSession } from "../lib/code-session";

const SECRET = "test-secret-for-code-signin";

function storeOf(records: ReturnType<typeof generateCodeRecord>["record"][]): CodeStore {
  return {
    async findByName(normalizedName: string) {
      return records.find((record) => record.name === normalizedName) ?? null;
    },
  };
}

beforeEach(() => {
  resetSignInThrottle();
  resetAuthAuditLog();
  process.env.CLARITY_SESSION_SECRET = SECRET;
});

afterEach(() => {
  delete process.env.CLARITY_CODES_JSON;
});

test("code entry is forgiving: case, spaces and missing dashes all normalize", () => {
  assert.equal(normalizeCode("cl-abcd-2345"), "CL-ABCD-2345");
  assert.equal(normalizeCode(" CL ABCD 2345 "), "CL-ABCD-2345");
  assert.equal(normalizeCode("abcd2345"), "CL-ABCD-2345");
  assert.equal(normalizeAuthorName("  Carine   Sanadina "), "carine sanadina");
});

test("generated records hold a salted hash, never the plaintext code", () => {
  const { code, record } = generateCodeRecord({ name: "Test Author", tier: "paid" });
  assert.match(code, /^CL-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(record.hash, hashCode(code, record.salt));
  assert.ok(!JSON.stringify(record).includes(code));
});

test("a valid name and code verify; every mismatch fails the same way", async () => {
  const issued = generateCodeRecord({ name: "Test Author", tier: "paid", expiresAt: "2999-01-01T00:00:00.000Z" });
  const store = storeOf([issued.record]);
  const good = await verifyAuthorCode("test author", issued.code.toLowerCase(), store);
  assert.equal(good.ok, true);
  const wrongCode = await verifyAuthorCode("Test Author", "CL-ZZZZ-9999", store);
  const wrongName = await verifyAuthorCode("Nobody Here", issued.code, store);
  assert.deepEqual(wrongCode, { ok: false });
  assert.deepEqual(wrongName, { ok: false });
});

test("developer and complimentary codes never expire", async () => {
  const dev = generateCodeRecord({ name: "Paul Iyogun", tier: "developer" });
  const comp = generateCodeRecord({ name: "Carine Sanadina", tier: "complimentary" });
  assert.equal(dev.record.expiresAt, null);
  assert.equal(comp.record.expiresAt, null);
  const store = storeOf([dev.record, comp.record]);
  const farFuture = new Date("2999-06-01T00:00:00.000Z");
  const devResult = await verifyAuthorCode("Paul Iyogun", dev.code, store, farFuture);
  const compResult = await verifyAuthorCode("Carine Sanadina", comp.code, store, farFuture);
  assert.equal(devResult.ok && devResult.match, "active");
  assert.equal(compResult.ok && compResult.match, "active");
  if (devResult.ok && devResult.match === "active") assert.equal(devResult.tier, "developer");
  if (compResult.ok && compResult.match === "active") assert.equal(compResult.tier, "complimentary");
});

test("an expired code still signs in, on the free tier, never a books lockout", async () => {
  const issued = generateCodeRecord({ name: "Old Author", tier: "paid", expiresAt: "2020-01-01T00:00:00.000Z" });
  const result = await verifyAuthorCode("Old Author", issued.code, storeOf([issued.record]));
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.match, "expired");
    assert.equal(result.tier, "free");
  }
  // A rescinded code behaves the same way: free tier, books untouched.
  const rescinded = generateCodeRecord({ name: "Pulled Author", tier: "paid" });
  rescinded.record.status = "rescinded";
  const pulled = await verifyAuthorCode("Pulled Author", rescinded.code, storeOf([rescinded.record]));
  assert.equal(pulled.ok, true);
  if (pulled.ok) {
    assert.equal(pulled.match, "rescinded");
    assert.equal(pulled.tier, "free");
  }
});

test("the throttle locks a name after repeated failures and an IP after a spray", () => {
  const ip = "203.0.113.7";
  for (let index = 0; index < 5; index += 1) recordSignInFailure(ip, "target author");
  assert.equal(signInLocked(ip, "target author"), true);
  assert.equal(signInLocked("198.51.100.2", "target author"), true, "the name lock follows the name, not the address");
  resetSignInThrottle();
  for (let index = 0; index < 20; index += 1) recordSignInFailure("203.0.113.9", `author ${index}`);
  assert.equal(signInLocked("203.0.113.9", "someone new"), true, "the address lock fires after a spray");
});

test("sessions are signed, expire, and the code expiry is the ceiling", () => {
  const token = signSession({ name: "Test Author", tier: "paid", exp: Math.floor(Date.now() / 1000) + 3600 }, SECRET);
  assert.equal(readSession(token, SECRET)?.tier, "paid");
  assert.equal(readSession(token, "wrong-secret"), null);
  assert.equal(readSession(`${token}x`, SECRET), null);
  const past = signSession({ name: "Test Author", tier: "paid", exp: Math.floor(Date.now() / 1000) - 10 }, SECRET);
  assert.equal(readSession(past, SECRET), null);
  const now = new Date("2026-01-01T00:00:00.000Z");
  const capped = sessionExpiry("2026-01-10T00:00:00.000Z", now);
  assert.equal(new Date(capped).toISOString(), "2026-01-10T00:00:00.000Z");
  const uncapped = sessionExpiry(null, now);
  assert.equal(uncapped - now.getTime(), 30 * 24 * 60 * 60 * 1000);
});

test("paid gates need a paid tier: free and signed-out never pass", () => {
  assert.equal(isPaidTier("paid"), true);
  assert.equal(isPaidTier("developer"), true);
  assert.equal(isPaidTier("complimentary"), true);
  assert.equal(isPaidTier("free"), false);
  assert.equal(isPaidTier(undefined), false);
  assert.equal(isPaidTierSession(null), false);
  assert.equal(isPaidTierSession({ name: "A", tier: "free" }), false);
  assert.equal(isPaidTierSession({ name: "A", tier: "paid" }), true);
});

function verifyRequest(body: unknown, ip: string): Request {
  return new Request("http://localhost/api/auth/verify", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });
}

test("the verify route answers one identical generic error for every failure kind", async () => {
  const issued = generateCodeRecord({ name: "Route Author", tier: "paid", expiresAt: "2999-01-01T00:00:00.000Z" });
  process.env.CLARITY_CODES_JSON = JSON.stringify([issued.record]);
  const wrongCode = await verifyRoute(verifyRequest({ name: "Route Author", code: "CL-ZZZZ-9999" }, "203.0.113.21"));
  const wrongName = await verifyRoute(verifyRequest({ name: "Ghost Author", code: issued.code }, "203.0.113.22"));
  const malformed = await verifyRoute(verifyRequest({ name: 42 }, "203.0.113.23"));
  const bodies = await Promise.all([wrongCode.json(), wrongName.json(), malformed.json()]);
  assert.equal(wrongCode.status, 401);
  assert.equal(wrongName.status, 401);
  assert.equal(malformed.status, 401);
  assert.equal(bodies[0].error, bodies[1].error);
  assert.equal(bodies[1].error, bodies[2].error);
  assert.ok(!JSON.stringify(bodies).includes(issued.code), "no response ever echoes a code");
});

test("the verify route signs a paid author in with a sealed cookie, and the audit log holds no codes", async () => {
  const issued = generateCodeRecord({ name: "Route Author", tier: "paid", expiresAt: "2999-01-01T00:00:00.000Z" });
  process.env.CLARITY_CODES_JSON = JSON.stringify([issued.record]);
  const response = await verifyRoute(verifyRequest({ name: "route author", code: issued.code.toLowerCase() }, "203.0.113.31"));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.tier, "paid");
  const cookie = response.headers.get("set-cookie") || "";
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=lax/);
  const token = cookie.split(";")[0].split("=").slice(1).join("=");
  const sessionResponse = await sessionRoute(new Request("http://localhost/api/auth/session", { headers: { cookie: `clarity-loop-session=${token}` } }));
  const sessionBody = await sessionResponse.json();
  assert.equal(sessionBody.session?.name, "Route Author");
  assert.equal(sessionBody.session?.tier, "paid");
  const anonymous = await sessionRoute(new Request("http://localhost/api/auth/session"));
  assert.equal((await anonymous.json()).session, null);
  const log = getAuthAuditLog();
  assert.ok(log.some((entry) => entry.outcome === "success"));
  assert.ok(!JSON.stringify(log).includes(issued.code));
  assert.ok(!JSON.stringify(log).includes("Route Author"));
});

test("the verify route locks out after the per-name failure limit", async () => {
  const issued = generateCodeRecord({ name: "Locked Author", tier: "paid", expiresAt: "2999-01-01T00:00:00.000Z" });
  process.env.CLARITY_CODES_JSON = JSON.stringify([issued.record]);
  for (let index = 0; index < 5; index += 1) {
    const attempt = await verifyRoute(verifyRequest({ name: "Locked Author", code: "CL-ZZZZ-9999" }, "203.0.113.41"));
    assert.equal(attempt.status, 401);
  }
  const sixth = await verifyRoute(verifyRequest({ name: "Locked Author", code: issued.code }, "203.0.113.41"));
  assert.equal(sixth.status, 429, "even the right code waits out the lock");
});
