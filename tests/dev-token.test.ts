import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { POST as devTokenPOST } from "../app/api/auth/dev-token/route";
import { POST as verifyPOST } from "../app/api/auth/verify/route";
import { POST as secretPOST } from "../app/api/dev-token/secret/route";
import { checkAudiobookAccess } from "../lib/audiobook-code-auth";
import { generateCodeRecord, signSession, SESSION_COOKIE, type SessionPayload } from "../lib/code-auth";
import { resetSignInThrottle } from "../lib/code-throttle";
import {
  audiobookRecordForSession,
  fullAccessSession,
  isFullAccessTier,
  matchTokenCode,
  matchTokenCodeForName,
  tokenSecrets,
  tokenTierDisplayName,
  translationRecordForSession,
} from "../lib/dev-token";
import { hotp, tokenCode, tokenCodeForStep, totp, verifyTokenCode, verifyTotp } from "../lib/totp";
import { hotpOnDevice, tokenCodeOnDevice, totpOnDevice, totpSecondsRemaining } from "../lib/totp-client";
import {
  base32Decode,
  base32Encode,
  formatTokenCode,
  TOKEN_CODE_ALPHABET,
  TOKEN_CODE_LENGTH,
  TOKEN_CODE_REJECT_LIMIT,
  tokenCodeFromBytes,
} from "../lib/totp-core";
import { checkTranslationAccess } from "../lib/translation-code-auth";

// The RFC 6238 SHA-1 test secret: ASCII "12345678901234567890" in base32.
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
// Two distinct fixture secrets for the two token tiers.
const DEV_SECRET = RFC_SECRET;
const CARINE_SECRET = base32Encode(new TextEncoder().encode("abcdefghijklmnopqrst"));

beforeEach(() => {
  resetSignInThrottle();
  process.env.CLARITY_SESSION_SECRET = "test-secret-for-dev-token";
  process.env.CLARITY_DEV_TOTP_SECRET = DEV_SECRET;
  process.env.CLARITY_CARINE_TOTP_SECRET = CARINE_SECRET;
  delete process.env.CLARITY_CODES_JSON;
});

afterEach(() => {
  delete process.env.CLARITY_SESSION_SECRET;
  delete process.env.CLARITY_DEV_TOTP_SECRET;
  delete process.env.CLARITY_CARINE_TOTP_SECRET;
  delete process.env.CLARITY_CODES_JSON;
});

/** A moment where the two fixture secrets produce cleanly separated codes. */
function cleanMoment(): Date {
  for (let step = 4_000_000; ; step += 1) {
    const at = new Date((step * 30 + 15) * 1000);
    const devCode = tokenCode(DEV_SECRET, at);
    const carineCode = tokenCode(CARINE_SECRET, at);
    if (devCode !== carineCode && !verifyTokenCode(CARINE_SECRET, devCode, at) && !verifyTokenCode(DEV_SECRET, carineCode, at)) {
      return at;
    }
  }
}

/** An alphabet-shaped code that matches neither secret anywhere in the token window. */
function wrongTokenCode(at: Date = new Date()): string {
  for (let n = 0; ; n += 1) {
    let candidate = "";
    let value = n;
    for (let position = 0; position < TOKEN_CODE_LENGTH; position += 1) {
      candidate = TOKEN_CODE_ALPHABET[value % TOKEN_CODE_ALPHABET.length] + candidate;
      value = Math.floor(value / TOKEN_CODE_ALPHABET.length);
    }
    if (matchTokenCode(candidate, at) === null) return candidate;
  }
}

function codeStoreJson(): { paul: string; carine: string; customer: string } {
  const paul = generateCodeRecord({ name: "Paul Iyogun", tier: "developer" });
  const carine = generateCodeRecord({ name: "Carine Sanadina", tier: "complimentary" });
  const customer = generateCodeRecord({ name: "Casey Customer", tier: "paid" });
  process.env.CLARITY_CODES_JSON = JSON.stringify([paul.record, carine.record, customer.record]);
  return { paul: paul.code, carine: carine.code, customer: customer.code };
}

// ---------------------------------------------------------------------------
// RFC 6238 vectors, and the client/server agreement
// ---------------------------------------------------------------------------

test("the server implementation reproduces the RFC 6238 SHA-1 test vectors", () => {
  const vectors: [number, string][] = [
    [59, "94287082"],
    [1111111109, "07081804"],
    [1111111111, "89005924"],
    [1234567890, "69279037"],
    [2000000000, "35353147"],
    [20000000000, "65353130"],
  ];
  for (const [seconds, expected] of vectors) {
    const at = new Date(seconds * 1000);
    assert.equal(totp(RFC_SECRET, at, 8), expected, `8-digit code at ${seconds}s`);
    assert.equal(totp(RFC_SECRET, at), String(Number(expected) % 1_000_000).padStart(6, "0"), `6-digit code at ${seconds}s`);
  }
});

test("base32 round-trips and decoding forgives case, spaces, dashes and padding", () => {
  assert.equal(base32Encode(new TextEncoder().encode("12345678901234567890")), RFC_SECRET);
  assert.deepEqual(base32Decode("gezd gnbv-gy3tqojq gezdgnbvgy3tqojq===="), base32Decode(RFC_SECRET));
});

test("the on-device implementation agrees with the server, digit for digit", async () => {
  for (const counter of [0, 1, 2, 12345, 37037036, 666666666]) {
    assert.equal(await hotpOnDevice(DEV_SECRET, counter), hotp(DEV_SECRET, counter), `counter ${counter}`);
    assert.equal(await hotpOnDevice(CARINE_SECRET, counter), hotp(CARINE_SECRET, counter), `counter ${counter}`);
  }
  const at = cleanMoment();
  assert.equal(await totpOnDevice(DEV_SECRET, at), totp(DEV_SECRET, at));
  assert.equal(totpSecondsRemaining(new Date(30_000)), 30);
  assert.equal(totpSecondsRemaining(new Date(59_000)), 1);
});

test("the verify window accepts one step either side and rejects two", () => {
  // The numeric primitive keeps its bank tolerance. The token path no
  // longer presents numeric codes (see the cutover pins below); this
  // pins the primitive itself, which the shared core still documents.
  const at = cleanMoment();
  const step = Math.floor(at.getTime() / 1000 / 30);
  assert.equal(verifyTotp(DEV_SECRET, hotp(DEV_SECRET, step - 1), at), true);
  assert.equal(verifyTotp(DEV_SECRET, hotp(DEV_SECRET, step), at), true);
  assert.equal(verifyTotp(DEV_SECRET, hotp(DEV_SECRET, step + 1), at), true);
  assert.equal(verifyTotp(DEV_SECRET, hotp(DEV_SECRET, step - 2), at), false);
  assert.equal(verifyTotp(DEV_SECRET, hotp(DEV_SECRET, step + 2), at), false);
  assert.equal(verifyTotp(DEV_SECRET, "12345", at), false, "short codes never verify");
  assert.equal(verifyTotp(DEV_SECRET, "not a code", at), false);
});

// ---------------------------------------------------------------------------
// The alphanumeric token code (Paul, 2026-12-31: "I need it to be
// alphanumerical directly from the token"). Same secret, same 30-second
// step, derived into 8 characters of the issued-code alphabet and shown
// as CL-XXXX-XXXX. The old 6-digit codes are not token codes any more.
// ---------------------------------------------------------------------------

const codeAuthSource = readFileSync(new URL("../lib/code-auth.ts", import.meta.url), "utf8");

test("the token code alphabet is the issued-code alphabet, exactly", () => {
  assert.equal(TOKEN_CODE_ALPHABET, "ABCDEFGHJKMNPQRSTUVWXYZ23456789");
  assert.match(codeAuthSource, /CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"/, "the shared alphabet and the issued-code alphabet are one string");
  // Issued codes only ever contain these characters.
  for (let n = 0; n < 25; n += 1) {
    const issued = generateCodeRecord({ name: "Charset Check", tier: "paid" });
    const body = issued.code.replace(/^CL-/, "").replace("-", "");
    assert.equal(body.length, TOKEN_CODE_LENGTH);
    for (const char of body) assert.ok(TOKEN_CODE_ALPHABET.includes(char), `${char} is in the shared alphabet`);
  }
});

test("the byte-to-character mapping rejects the biased bytes", () => {
  // 31 characters do not divide 256; bytes at or above 248 (8 x 31)
  // are skipped so every character keeps exactly 8 byte values.
  assert.equal(TOKEN_CODE_ALPHABET.length, 31);
  assert.equal(TOKEN_CODE_REJECT_LIMIT, 248);
  assert.equal(TOKEN_CODE_REJECT_LIMIT, Math.floor(256 / TOKEN_CODE_ALPHABET.length) * TOKEN_CODE_ALPHABET.length);
  assert.equal(tokenCodeFromBytes(new Uint8Array([248, 255, 0, 31, 62])), "AAA", "rejected bytes are skipped, accepted bytes map by modulo");
  assert.equal(tokenCodeFromBytes(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])), TOKEN_CODE_ALPHABET.slice(0, TOKEN_CODE_LENGTH));
});

test("the on-device token code agrees with the server, character for character", async () => {
  for (const step of [0, 1, 2, 12345, 37037036, 666666666]) {
    const at = new Date((step * 30 + 15) * 1000);
    assert.equal(await tokenCodeOnDevice(DEV_SECRET, at), tokenCode(DEV_SECRET, at), `developer step ${step}`);
    assert.equal(await tokenCodeOnDevice(CARINE_SECRET, at), tokenCode(CARINE_SECRET, at), `complimentary step ${step}`);
  }
  const code = tokenCode(DEV_SECRET, cleanMoment());
  assert.equal(code.length, TOKEN_CODE_LENGTH);
  for (const char of code) assert.ok(TOKEN_CODE_ALPHABET.includes(char));
  assert.match(formatTokenCode(code), /^CL-[A-Z2-9]{4}-[A-Z2-9]{4}$/, "the presented shape is CL-XXXX-XXXX");
});

test("the token window accepts three steps either side and rejects four", () => {
  const at = cleanMoment();
  const step = Math.floor(at.getTime() / 1000 / 30);
  for (const offset of [-3, -2, -1, 0, 1, 2, 3]) {
    assert.equal(verifyTokenCode(DEV_SECRET, tokenCodeForStep(DEV_SECRET, step + offset), at), true, `step ${offset} accepted`);
    assert.equal(matchTokenCode(tokenCodeForStep(DEV_SECRET, step + offset), at), "developer", `step ${offset} matches at the token match`);
  }
  for (const offset of [-4, 4]) {
    assert.equal(verifyTokenCode(DEV_SECRET, tokenCodeForStep(DEV_SECRET, step + offset), at), false, `step ${offset} refused`);
    assert.equal(matchTokenCode(tokenCodeForStep(DEV_SECRET, step + offset), at), null, `step ${offset} matches nothing`);
  }
});

// ---------------------------------------------------------------------------
// Tier separation: a code only ever speaks for its own secret
// ---------------------------------------------------------------------------

test("each token code matches only its own tier, never the other", () => {
  const at = cleanMoment();
  assert.equal(matchTokenCode(tokenCode(DEV_SECRET, at), at), "developer");
  assert.equal(matchTokenCode(tokenCode(CARINE_SECRET, at), at), "complimentary");
  assert.equal(verifyTokenCode(CARINE_SECRET, tokenCode(DEV_SECRET, at), at), false);
  assert.equal(verifyTokenCode(DEV_SECRET, tokenCode(CARINE_SECRET, at), at), false);
  assert.equal(matchTokenCode(wrongTokenCode(at), at), null);
});

test("the token's old 6-digit codes are not token codes any more", () => {
  // The cutover, pinned: a perfectly valid numeric TOTP for the right
  // secret at the right moment — the code the token showed before
  // this change — matches nothing on the token path.
  const at = cleanMoment();
  assert.equal(matchTokenCode(totp(DEV_SECRET, at), at), null);
  assert.equal(matchTokenCode(totp(CARINE_SECRET, at), at), null);
  assert.equal(matchTokenCodeForName("Paul Iyogun", totp(DEV_SECRET, at), at), null);
});

test("tokenSecrets reports both configured secrets and nulls when unconfigured", () => {
  assert.deepEqual(tokenSecrets(), { developer: DEV_SECRET, complimentary: CARINE_SECRET });
  delete process.env.CLARITY_DEV_TOTP_SECRET;
  delete process.env.CLARITY_CARINE_TOTP_SECRET;
  assert.deepEqual(tokenSecrets(), { developer: null, complimentary: null });
  assert.equal(matchTokenCode(tokenCode(DEV_SECRET, cleanMoment()), cleanMoment()), null, "no secret configured, no match");
});

test("token display names come from the code store, with a plain fallback", () => {
  assert.equal(tokenTierDisplayName("developer"), "Developer");
  assert.equal(tokenTierDisplayName("complimentary"), "Complimentary");
  codeStoreJson();
  assert.equal(tokenTierDisplayName("developer"), "Paul Iyogun");
  assert.equal(tokenTierDisplayName("complimentary"), "Carine Sanadina");
});

// ---------------------------------------------------------------------------
// The token sign-in route
// ---------------------------------------------------------------------------

function devTokenRequest(body: unknown, ip: string): Request {
  return new Request("http://localhost/api/auth/dev-token", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });
}

test("a developer token code mints a developer session; a complimentary code mints complimentary", async () => {
  codeStoreJson();
  // The codes are generated by the on-device implementation and
  // verified by the server route: the exact round trip the token app
  // and the studio perform, in the alphanumeric shape on both sides.
  const devResponse = await devTokenPOST(devTokenRequest({ code: formatTokenCode(await tokenCodeOnDevice(DEV_SECRET)) }, "203.0.113.71"));
  assert.equal(devResponse.status, 200);
  const devBody = await devResponse.json();
  assert.equal(devBody.tier, "developer");
  assert.equal(devBody.name, "Paul Iyogun");
  const cookie = devResponse.headers.get("set-cookie") || "";
  assert.match(cookie, new RegExp(`${SESSION_COOKIE}=`));
  assert.match(cookie, /HttpOnly/);

  const carineResponse = await devTokenPOST(devTokenRequest({ code: formatTokenCode(await tokenCodeOnDevice(CARINE_SECRET)) }, "203.0.113.72"));
  assert.equal(carineResponse.status, 200);
  const carineBody = await carineResponse.json();
  assert.equal(carineBody.tier, "complimentary");
  assert.equal(carineBody.name, "Carine Sanadina");
});

test("a token code three steps old still signs in; four steps old does not", async () => {
  const step = Math.floor(Date.now() / 1000 / 30);
  const threeOld = await devTokenPOST(devTokenRequest({ code: tokenCodeForStep(DEV_SECRET, step - 3) }, "203.0.113.76"));
  assert.equal(threeOld.status, 200, "the wider window covers reading, switching and typing time");
  const fourOld = await devTokenPOST(devTokenRequest({ code: tokenCodeForStep(DEV_SECRET, step - 4) }, "203.0.113.77"));
  assert.equal(fourOld.status, 401);
});

test("wrong, stale and malformed token codes share one generic refusal", async () => {
  const wrong = await devTokenPOST(devTokenRequest({ code: wrongTokenCode() }, "203.0.113.81"));
  const staleStep = Math.floor(Date.now() / 1000 / 30) - 4;
  const stale = await devTokenPOST(devTokenRequest({ code: tokenCodeForStep(DEV_SECRET, staleStep) }, "203.0.113.82"));
  const malformed = await devTokenPOST(devTokenRequest({ code: 42 }, "203.0.113.83"));
  const numeric = await devTokenPOST(devTokenRequest({ code: totp(DEV_SECRET) }, "203.0.113.84"));
  const bodies = await Promise.all([wrong.json(), stale.json(), malformed.json(), numeric.json()]);
  for (const response of [wrong, stale, malformed, numeric]) assert.equal(response.status, 401);
  for (const body of bodies) assert.equal(body.error, bodies[0].error, "one generic error for every failure");
});

test("repeated token failures lock the door, even for a correct code", async () => {
  const ip = "203.0.113.91";
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await devTokenPOST(devTokenRequest({ code: wrongTokenCode() }, ip));
    assert.equal(response.status, 401);
  }
  const locked = await devTokenPOST(devTokenRequest({ code: tokenCode(DEV_SECRET) }, ip));
  assert.equal(locked.status, 429);
});

// ---------------------------------------------------------------------------
// The one-time secret release: developer code only
// ---------------------------------------------------------------------------

function secretRequest(body: unknown, ip: string): Request {
  return new Request("http://localhost/api/dev-token/secret", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });
}

test("the developer code, and only the developer code, draws the token secrets", async () => {
  const codes = codeStoreJson();
  const ok = await secretPOST(secretRequest({ name: "Paul Iyogun", code: codes.paul }, "203.0.113.101"));
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("cache-control") || "", /no-store/);
  const okBody = await ok.json();
  assert.equal(okBody.developer, DEV_SECRET);
  assert.equal(okBody.complimentary, CARINE_SECRET);

  const refusals: [unknown, string][] = [
    [{ name: "Carine Sanadina", code: codes.carine }, "203.0.113.102"],
    [{ name: "Casey Customer", code: codes.customer }, "203.0.113.103"],
    [{ name: "Paul Iyogun", code: "CL-XXXX-XXXX" }, "203.0.113.104"],
    [{ name: "Paul Iyogun" }, "203.0.113.105"],
  ];
  const errors: string[] = [];
  for (const [body, ip] of refusals) {
    const response = await secretPOST(secretRequest(body, ip));
    assert.equal(response.status, 401);
    const parsed = await response.json();
    errors.push(parsed.error);
    assert.ok(!JSON.stringify(parsed).includes(DEV_SECRET), "a refusal never carries a secret");
    assert.ok(!JSON.stringify(parsed).includes(CARINE_SECRET), "a refusal never carries a secret");
  }
  assert.ok(errors.every((error) => error === errors[0]), "every refusal is the same generic message");
});

// ---------------------------------------------------------------------------
// The gate matrix: the two free-forever tiers open the paid add-ons,
// a paying customer's session does not
// ---------------------------------------------------------------------------

function session(tier: SessionPayload["tier"]): SessionPayload {
  return { name: tier === "complimentary" ? "Carine Sanadina" : "Paul Iyogun", tier, exp: Math.floor(Date.now() / 1000) + 3600 };
}

test("full-access sessions stand in as unbound developer records at both add-on gates", async () => {
  for (const tier of ["developer", "complimentary"] as const) {
    const audio = await checkAudiobookAccess({ session: session(tier), bookId: "any-book" });
    assert.equal(audio.allowed, true, `audiobook gate accepts ${tier}`);
    if (audio.allowed) {
      assert.equal(audio.record.tier, "developer");
      assert.equal(audio.record.boundBookId, null);
      assert.equal(audio.firstUse, false);
    }
    const translation = await checkTranslationAccess({ session: session(tier), bookId: "any-book", targetLanguage: "es" });
    assert.equal(translation.allowed, true, `translation gate accepts ${tier}`);
    if (translation.allowed) {
      assert.equal(translation.record.tier, "developer");
      assert.equal(translation.record.boundBookId, null);
      assert.equal(translation.record.boundLanguage, null);
    }
  }
});

test("a paying customer's session gains nothing at the add-on gates", async () => {
  for (const tier of ["paid", "free"] as const) {
    const audio = await checkAudiobookAccess({ session: session(tier), bookId: "any-book" });
    assert.deepEqual(audio, { allowed: false, reason: "no-code" });
    const translation = await checkTranslationAccess({ session: session(tier), bookId: "any-book", targetLanguage: "es" });
    assert.deepEqual(translation, { allowed: false, reason: "no-code" });
  }
  const anonymous = await checkAudiobookAccess({ bookId: "any-book" });
  assert.deepEqual(anonymous, { allowed: false, reason: "no-code" });
});

test("fullAccessSession reads only the two free-forever tiers from a request", () => {
  const requestWith = (payload: SessionPayload | null): Request => {
    const headers: Record<string, string> = {};
    if (payload) headers.cookie = `${SESSION_COOKIE}=${signSession(payload)}`;
    return new Request("http://localhost/", { headers });
  };
  assert.equal(fullAccessSession(requestWith(session("developer")))?.tier, "developer");
  assert.equal(fullAccessSession(requestWith(session("complimentary")))?.tier, "complimentary");
  assert.equal(fullAccessSession(requestWith(session("paid"))), null);
  assert.equal(fullAccessSession(requestWith(null)), null);
  assert.equal(isFullAccessTier("developer"), true);
  assert.equal(isFullAccessTier("complimentary"), true);
  assert.equal(isFullAccessTier("paid"), false);
  assert.equal(isFullAccessTier("free"), false);
  assert.equal(isFullAccessTier(null), false);
  const audioRecord = audiobookRecordForSession(session("complimentary"));
  assert.equal(audioRecord.holder, "Carine Sanadina");
  assert.equal(audioRecord.status, "active");
  const translationRecord = translationRecordForSession(session("developer"));
  assert.equal(translationRecord.holder, "Paul Iyogun");
  assert.equal(translationRecord.status, "active");
});

// ---------------------------------------------------------------------------
// Token app contract pins
// ---------------------------------------------------------------------------

const tokenPage = readFileSync(new URL("../app/token/page.tsx", import.meta.url), "utf8");
const tokenManifest = readFileSync(new URL("../public/token.webmanifest", import.meta.url), "utf8");
const tokenApp = readFileSync(new URL("../components/TokenApp.tsx", import.meta.url), "utf8");
const tokenCss = readFileSync(new URL("../app/token.css", import.meta.url), "utf8");
const tokenIconRoute = readFileSync(new URL("../app/token/icon.tsx", import.meta.url), "utf8");
const tokenAppleIconRoute = readFileSync(new URL("../app/token/apple-icon.tsx", import.meta.url), "utf8");
const tokenIconImage = readFileSync(new URL("../components/TokenIconImage.tsx", import.meta.url), "utf8");
const rootLayout = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
const authDialog = readFileSync(new URL("../components/AuthDialog.tsx", import.meta.url), "utf8");

test("the token app installs as its own app and stays out of search", () => {
  assert.match(tokenPage, /manifest: "\/token\.webmanifest"/);
  assert.match(tokenPage, /title: "Clarity Loop Token"/);
  assert.match(tokenPage, /index: false/);
  const manifest = JSON.parse(tokenManifest) as { name: string; short_name: string; start_url: string; display: string };
  assert.equal(manifest.name, "Clarity Loop Token");
  assert.equal(manifest.short_name, "CL Token");
  assert.equal(manifest.start_url, "/token");
  assert.equal(manifest.display, "standalone");
});

test("the token page carries the iOS home-screen tags and its own icon", () => {
  // iOS installs from the page's head tags, not the manifest: the apple
  // title names the home-screen app, and the legacy apple-prefixed
  // capable tag is what iOS acts on (Next's appleWebApp.capable emits
  // only the standard mobile-web-app-capable name).
  assert.match(tokenPage, /applicationName: "CL Token"/);
  assert.match(tokenPage, /appleWebApp: \{\s*capable: true/);
  assert.match(tokenPage, /title: "CL Token"/);
  assert.match(tokenPage, /"apple-mobile-web-app-capable": "yes"/);
  assert.match(tokenPage, /apple: \[\{ url: "\/token\/apple-icon", sizes: "180x180"/);
  assert.doesNotMatch(tokenPage, /apple-icon\.png/, "the token never borrows the studio's apple icon");
  // The segment icon routes generate the token's own gold-key PNGs.
  assert.match(tokenIconRoute, /ImageResponse/);
  assert.match(tokenIconRoute, /width: 512, height: 512/);
  assert.match(tokenAppleIconRoute, /ImageResponse/);
  assert.match(tokenAppleIconRoute, /width: 180, height: 180/);
  assert.match(tokenIconImage, /#101d35/);
  assert.match(tokenIconImage, /#d9b45b/);
  // The manifest agrees with the head tags and points at the token's
  // own icon, never the studio's /icon.png.
  const manifest = JSON.parse(tokenManifest) as {
    icons: { src: string; sizes: string; purpose?: string }[];
    theme_color: string;
  };
  assert.ok(manifest.icons.length >= 2);
  for (const icon of manifest.icons) {
    assert.equal(icon.src, "/token/icon");
    assert.equal(icon.sizes, "512x512");
  }
  assert.ok(manifest.icons.some((icon) => icon.purpose === "maskable"));
  assert.equal(manifest.theme_color, "#101d35");
  // The main app's install identity is untouched by all of this.
  assert.match(rootLayout, /manifest: "\/manifest\.webmanifest"/);
  assert.doesNotMatch(rootLayout, /token\.webmanifest/);
});

test("the token app holds exactly two panels and keeps secrets out of the source", () => {
  assert.match(tokenApp, /label: "Paul", tierLine: "Developer"/);
  assert.match(tokenApp, /label: "Carine", tierLine: "Complimentary"/);
  assert.match(tokenApp, /"clarity-loop-token-secrets-v1"/);
  assert.match(tokenApp, /fetch\("\/api\/dev-token\/secret"/);
  assert.match(tokenApp, /Remove the token from this device/);
  assert.doesNotMatch(tokenApp, /CLARITY_DEV_TOTP_SECRET|CLARITY_CARINE_TOTP_SECRET/, "no secret material in the client source");
  assert.match(tokenCss, /\.token-panel/);
});

test("each token panel carries an explicit Copy button for its live code", () => {
  // Paul asked for a real button, not only tap-the-code: both panels
  // render from the same panels map, and each one gets the button.
  assert.match(tokenApp, /panels\.map\(\(panel\)/);
  assert.match(tokenApp, /className="token-copy-button"/);
  assert.match(tokenApp, /copiedKey === panel\.key \? "Copied" : "Copy"/);
  // The button and the tappable code share one handler, which writes the
  // panel's currently rendered code - the live value from the tick, never
  // a captured stale one - to the clipboard as the full CL-XXXX-XXXX
  // string, exactly what the panel shows and the sign-in box wants.
  assert.match(tokenApp, /const copyCode = async \(panel: PanelState\)/);
  assert.match(tokenApp, /navigator\.clipboard\.writeText\(formatTokenCode\(panel\.code\)\)/);
  assert.match(tokenApp, /className="token-code" onClick=\{\(\) => \{ void copyCode\(panel\); \}\}/);
  assert.match(tokenApp, /className="token-copy-button" onClick=\{\(\) => \{ void copyCode\(panel\); \}\}/);
  // The Copied confirmation rests on the button for about two seconds.
  assert.match(tokenApp, /current === panel\.key \? null : current\)\), 2000\)/);
  // A real thumb-sized button, styled in the token stylesheet.
  assert.match(tokenCss, /\.token-copy-button\s*\{/);
  assert.match(tokenCss, /\.token-copy-button[^}]*min-height: 48px/);
});

test("the token app carries the ETL credit line on every screen", () => {
  // Paul's credit, word for word, rendered in the card footer outside
  // the phase blocks so it shows during setup and on the codes screen.
  assert.match(tokenApp, /className="token-credit">by ETL GIS Consulting LLC</);
  assert.match(tokenCss, /\.token-credit\s*\{/);
});

test("the sign-in dialog offers the token route beside the code route", () => {
  assert.match(authDialog, /Sign in with a token code instead/);
  assert.match(authDialog, /fetch\("\/api\/auth\/dev-token"/);
});

// ---------------------------------------------------------------------------
// The natural door: the ordinary name-and-code sign-in also takes the
// token's code. The token's code has the issued codes' own shape now
// (CL-XXXX-XXXX, 8 alphanumeric characters), so the door takes it in
// every typed form of that shape — bare body, CL- in front, small
// letters, spaces for dashes — under the holder's name in its natural
// forms (full name, or first name alone). Static verification runs
// first on the server and is untouched: an issued code is always the
// static code it is, and only a value no static record matches can
// fall through to the token match.
//
// The token's earlier shapes are history, pinned as refusals below:
// the bare 6 digits of its first design, and the CL-123456 form of
// its second, are not token codes any more.
// ---------------------------------------------------------------------------

function verifyRequest(body: unknown, ip: string): Request {
  return new Request("http://localhost/api/auth/verify", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });
}

test("a token code typed at the ordinary sign-in door signs its owner in at its own tier", async () => {
  codeStoreJson();
  // The code is generated by the on-device implementation and verified
  // by the server route: the exact round trip Paul's phone and the
  // studio perform, character for character on both sides.
  const paulResponse = await verifyPOST(verifyRequest({ name: "Paul Iyogun", code: formatTokenCode(await tokenCodeOnDevice(DEV_SECRET)) }, "203.0.113.131"));
  assert.equal(paulResponse.status, 200);
  const paulBody = await paulResponse.json();
  assert.equal(paulBody.tier, "developer");
  assert.equal(paulBody.name, "Paul Iyogun");
  assert.match(paulResponse.headers.get("set-cookie") || "", new RegExp(`${SESSION_COOKIE}=`));

  const carineResponse = await verifyPOST(verifyRequest({ name: "Carine Sanadina", code: formatTokenCode(await tokenCodeOnDevice(CARINE_SECRET)) }, "203.0.113.132"));
  assert.equal(carineResponse.status, 200);
  const carineBody = await carineResponse.json();
  assert.equal(carineBody.tier, "complimentary");
  assert.equal(carineBody.name, "Carine Sanadina");
});

test("a token code under the other holder's name is refused at the ordinary door", async () => {
  codeStoreJson();
  const paulsCodeWrongName = await verifyPOST(verifyRequest({ name: "Carine Sanadina", code: formatTokenCode(tokenCode(DEV_SECRET)) }, "203.0.113.141"));
  assert.equal(paulsCodeWrongName.status, 401);
  const carinesCodeWrongName = await verifyPOST(verifyRequest({ name: "Paul Iyogun", code: formatTokenCode(tokenCode(CARINE_SECRET)) }, "203.0.113.142"));
  assert.equal(carinesCodeWrongName.status, 401);
});

test("the ordinary door takes no numeric code from the token, and static codes still rule it", async () => {
  const codes = codeStoreJson();
  const numeric = await verifyPOST(verifyRequest({ name: "Paul Iyogun", code: totp(DEV_SECRET) }, "203.0.113.151"));
  assert.equal(numeric.status, 401, "the token's old 6 numbers are not a code any more");
  const eightDigits = await verifyPOST(verifyRequest({ name: "Paul Iyogun", code: "12345678" }, "203.0.113.154"));
  assert.equal(eightDigits.status, 401, "an 8-digit string is not a token code and not a CL code");
  const paulStatic = await verifyPOST(verifyRequest({ name: "Paul Iyogun", code: codes.paul }, "203.0.113.152"));
  assert.equal(paulStatic.status, 200);
  assert.equal((await paulStatic.json()).tier, "developer");
  const customerStatic = await verifyPOST(verifyRequest({ name: "Casey Customer", code: codes.customer }, "203.0.113.153"));
  assert.equal(customerStatic.status, 200);
  assert.equal((await customerStatic.json()).tier, "paid");
});

test("matchTokenCodeForName binds the token code to its tier's roster name", () => {
  codeStoreJson();
  const at = cleanMoment();
  assert.equal(matchTokenCodeForName("Paul Iyogun", tokenCode(DEV_SECRET, at), at), "developer");
  assert.equal(matchTokenCodeForName("Carine Sanadina", tokenCode(CARINE_SECRET, at), at), "complimentary");
  assert.equal(matchTokenCodeForName("Carine Sanadina", tokenCode(DEV_SECRET, at), at), null, "Paul's code never speaks for Carine's name");
  assert.equal(matchTokenCodeForName("Paul Iyogun", tokenCode(CARINE_SECRET, at), at), null, "Carine's code never speaks for Paul's name");
  assert.equal(matchTokenCodeForName("Paul Iyogun", "12345678", at), null, "a digit string is never the token shape");
  assert.equal(matchTokenCodeForName("Paul Iyogun", formatTokenCode(tokenCode(DEV_SECRET, at)), at), "developer", "the full CL-XXXX-XXXX form is the token's own shape");
  assert.equal(matchTokenCodeForName("Paul Iyogun", wrongTokenCode(at), at), null);
});

test("matchTokenCodeForName accepts the token code in every typed shape of CL-XXXX-XXXX", () => {
  codeStoreJson();
  const at = cleanMoment();
  const code = tokenCode(DEV_SECRET, at);
  const shapes = [
    code,
    formatTokenCode(code),
    `CL${code}`,
    `CL ${code.slice(0, 4)} ${code.slice(4)}`,
    formatTokenCode(code).toLowerCase(),
    `${code.slice(0, 4)} ${code.slice(4)}`,
  ];
  for (const typed of shapes) {
    assert.equal(matchTokenCodeForName("Paul Iyogun", typed, at), "developer", `typed as ${typed}`);
  }
  // The shapes stay bound to the name: Paul's code under Carine's
  // name still fails, and hers under his.
  assert.equal(matchTokenCodeForName("Carine Sanadina", formatTokenCode(code), at), null);
  assert.equal(matchTokenCodeForName("Paul Iyogun", formatTokenCode(tokenCode(CARINE_SECRET, at)), at), null);
  // Shapes that are not exactly the token's characters never qualify.
  assert.equal(matchTokenCodeForName("Paul Iyogun", `${formatTokenCode(code)}A`, at), null, "9 characters is not the token shape");
  assert.equal(matchTokenCodeForName("Paul Iyogun", code.slice(0, 7), at), null, "7 characters is not the token shape");
  assert.equal(matchTokenCodeForName("Paul Iyogun", `XX-${code}`, at), null, "a foreign prefix is not the CL");
  assert.equal(matchTokenCodeForName("Paul Iyogun", totp(DEV_SECRET, at), at), null, "the old numeric code is not the token shape");
});

test("matchTokenCodeForName answers to the holder's name in its natural forms", () => {
  codeStoreJson();
  const at = cleanMoment();
  const code = tokenCode(DEV_SECRET, at);
  for (const typed of ["Paul Iyogun", "paul iyogun", "  Paul   Iyogun ", "Paul", "paul"]) {
    assert.equal(matchTokenCodeForName(typed, code, at), "developer", `name typed as ${JSON.stringify(typed)}`);
  }
  const carineCode = tokenCode(CARINE_SECRET, at);
  for (const typed of ["Carine Sanadina", "CARINE SANADINA", "Carine"]) {
    assert.equal(matchTokenCodeForName(typed, carineCode, at), "complimentary", `name typed as ${JSON.stringify(typed)}`);
  }
  // A first name alone never crosses tiers: the code binds to its own
  // tier's roster, so "Paul" with Carine's code fails, and the reverse.
  assert.equal(matchTokenCodeForName("Paul", carineCode, at), null);
  assert.equal(matchTokenCodeForName("Carine", code, at), null);
  // A stranger's name fails even with a live code.
  assert.equal(matchTokenCodeForName("Casey Customer", code, at), null);
});

test("the name on the static code record counts when it differs from the display name", () => {
  // A record whose display name is the long form of the holder's name
  // while its name key is the short form: the token answers to both,
  // and to the first name alone.
  const generated = generateCodeRecord({ name: "Paul Iyogun", tier: "developer" });
  generated.record.displayName = "Paul A. K. Iyogun";
  process.env.CLARITY_CODES_JSON = JSON.stringify([generated.record]);
  const at = cleanMoment();
  const code = tokenCode(DEV_SECRET, at);
  assert.equal(matchTokenCodeForName("Paul A. K. Iyogun", code, at), "developer");
  assert.equal(matchTokenCodeForName("Paul Iyogun", code, at), "developer");
  assert.equal(matchTokenCodeForName("Paul", code, at), "developer");
});

test("the ordinary door signs the token holder in however the code was typed", async () => {
  codeStoreJson();
  const shapes: [string, (code: string) => string][] = [
    ["bare body", (code) => code],
    ["full CL-XXXX-XXXX", (code) => formatTokenCode(code)],
    ["CL in front, no dashes", (code) => `CL${code}`],
    ["small letters", (code) => formatTokenCode(code).toLowerCase()],
    ["spaces for dashes", (code) => `CL ${code.slice(0, 4)} ${code.slice(4)}`],
  ];
  let n = 0;
  for (const [label, shape] of shapes) {
    n += 1;
    const response = await verifyPOST(verifyRequest({ name: "Paul Iyogun", code: shape(tokenCode(DEV_SECRET)) }, `203.0.113.${160 + n}`));
    assert.equal(response.status, 200, label);
    assert.equal((await response.json()).tier, "developer", label);
  }
  // First name alone, with the full CL-shaped code — the way Paul
  // types it. The session still carries the roster name.
  const firstName = await verifyPOST(verifyRequest({ name: "Paul", code: formatTokenCode(tokenCode(DEV_SECRET)) }, "203.0.113.170"));
  assert.equal(firstName.status, 200);
  const firstNameBody = await firstName.json();
  assert.equal(firstNameBody.tier, "developer");
  assert.equal(firstNameBody.name, "Paul Iyogun");
  // And the full shape under the other holder's name still fails.
  const crossed = await verifyPOST(verifyRequest({ name: "Carine Sanadina", code: formatTokenCode(tokenCode(DEV_SECRET)) }, "203.0.113.171"));
  assert.equal(crossed.status, 401);
});

test("a static code is verified as a static code, never reinterpreted as a token code", async () => {
  const codes = codeStoreJson();
  const at = cleanMoment();
  assert.equal(matchTokenCodeForName("Paul Iyogun", codes.paul, at), null, "an issued code does not match the token derivation — and the route never reaches the token match for it anyway");
  assert.equal(matchTokenCodeForName("Paul Iyogun", codes.paul.replace("CL-", "CL"), at), null);
  const response = await verifyPOST(verifyRequest({ name: "Paul Iyogun", code: codes.paul }, "203.0.113.180"));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.tier, "developer");
  assert.equal(body.status, "active");
});

test("each token panel tells the holder how to use the code at the sign-in box", () => {
  assert.match(tokenApp, /className="token-panel-help">Type your name and this code in the Clarity Loop sign-in box\./);
  assert.match(tokenCss, /\.token-panel-help\s*\{/);
});

test("the token presents its code in the studio's own shape, CL-XXXX-XXXX", () => {
  // Paul, 2026-12-31: "I need it to be alphanumerical directly from
  // the token." The panel derives the alphanumeric code on device and
  // renders it whole - CL- plus 4 characters, a dash, 4 more - through
  // the shared formatter, and the copy handler hands over that same
  // full string, so what Paul pastes into the sign-in box is what he
  // sees. The secret and the setup are the ones the token already
  // holds; only the derivation changed.
  assert.match(tokenApp, /tokenCodeOnDevice\(entry\.secret, now\)/);
  assert.match(tokenApp, /panel\.code \? formatTokenCode\(panel\.code\) : "······"/);
  assert.match(tokenApp, /navigator\.clipboard\.writeText\(formatTokenCode\(panel\.code\)\)/);
  assert.doesNotMatch(tokenApp, /totpOnDevice/, "the numeric generator no longer feeds the panels");
  assert.doesNotMatch(tokenApp, /`CL-\$\{panel\.code\}`/, "the code is not CL- plus bare digits any more");
});

test("the sign-in dialog treats a token code as what it now is: a CL-shaped code", () => {
  // The token's code has the issued codes' own shape, so the dialog's
  // digit-run machinery from the numeric era is gone: the ordinary
  // field and formatter carry a token code exactly as they carry an
  // issued one, the token form formats its input the same way, and
  // the help lines describe the token's code in its new shape.
  assert.doesNotMatch(authDialog, /tokenDigitsOf/, "the numeric token path is out of the dialog");
  assert.doesNotMatch(authDialog, /6 numbers/, "the help line no longer promises numbers");
  assert.match(authDialog, /the code the token shows/);
  assert.match(authDialog, /shaped like CL-XXXX-XXXX\. It changes every 30 seconds/);
  assert.match(authDialog, /value=\{tokenCode\} onChange=\{\(event\) => setTokenCode\(formatCodeInput\(event\.target\.value\)\)\}/);
});
