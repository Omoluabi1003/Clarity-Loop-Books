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
import { hotp, totp, verifyTotp } from "../lib/totp";
import { hotpOnDevice, totpOnDevice, totpSecondsRemaining } from "../lib/totp-client";
import { base32Decode, base32Encode } from "../lib/totp-core";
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
    const devCode = totp(DEV_SECRET, at);
    const carineCode = totp(CARINE_SECRET, at);
    if (devCode !== carineCode && !verifyTotp(CARINE_SECRET, devCode, at) && !verifyTotp(DEV_SECRET, carineCode, at)) {
      return at;
    }
  }
}

function wrongCode(at: Date = new Date()): string {
  for (let n = 0; ; n += 1) {
    const candidate = String(n).padStart(6, "0");
    if (!verifyTotp(DEV_SECRET, candidate, at) && !verifyTotp(CARINE_SECRET, candidate, at)) return candidate;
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
// Tier separation: a code only ever speaks for its own secret
// ---------------------------------------------------------------------------

test("each token code matches only its own tier, never the other", () => {
  const at = cleanMoment();
  assert.equal(matchTokenCode(totp(DEV_SECRET, at), at), "developer");
  assert.equal(matchTokenCode(totp(CARINE_SECRET, at), at), "complimentary");
  assert.equal(verifyTotp(CARINE_SECRET, totp(DEV_SECRET, at), at), false);
  assert.equal(verifyTotp(DEV_SECRET, totp(CARINE_SECRET, at), at), false);
  assert.equal(matchTokenCode(wrongCode(at), at), null);
});

test("tokenSecrets reports both configured secrets and nulls when unconfigured", () => {
  assert.deepEqual(tokenSecrets(), { developer: DEV_SECRET, complimentary: CARINE_SECRET });
  delete process.env.CLARITY_DEV_TOTP_SECRET;
  delete process.env.CLARITY_CARINE_TOTP_SECRET;
  assert.deepEqual(tokenSecrets(), { developer: null, complimentary: null });
  assert.equal(matchTokenCode(totp(DEV_SECRET, cleanMoment()), cleanMoment()), null, "no secret configured, no match");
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
  const devResponse = await devTokenPOST(devTokenRequest({ code: totp(DEV_SECRET) }, "203.0.113.71"));
  assert.equal(devResponse.status, 200);
  const devBody = await devResponse.json();
  assert.equal(devBody.tier, "developer");
  assert.equal(devBody.name, "Paul Iyogun");
  const cookie = devResponse.headers.get("set-cookie") || "";
  assert.match(cookie, new RegExp(`${SESSION_COOKIE}=`));
  assert.match(cookie, /HttpOnly/);

  const carineResponse = await devTokenPOST(devTokenRequest({ code: totp(CARINE_SECRET) }, "203.0.113.72"));
  assert.equal(carineResponse.status, 200);
  const carineBody = await carineResponse.json();
  assert.equal(carineBody.tier, "complimentary");
  assert.equal(carineBody.name, "Carine Sanadina");
});

test("wrong, stale and malformed token codes share one generic refusal", async () => {
  const wrong = await devTokenPOST(devTokenRequest({ code: wrongCode() }, "203.0.113.81"));
  const staleStep = Math.floor(Date.now() / 1000 / 30) - 3;
  const stale = await devTokenPOST(devTokenRequest({ code: hotp(DEV_SECRET, staleStep) }, "203.0.113.82"));
  const malformed = await devTokenPOST(devTokenRequest({ code: 42 }, "203.0.113.83"));
  const short = await devTokenPOST(devTokenRequest({ code: "12345" }, "203.0.113.84"));
  const bodies = await Promise.all([wrong.json(), stale.json(), malformed.json(), short.json()]);
  for (const response of [wrong, stale, malformed, short]) assert.equal(response.status, 401);
  for (const body of bodies) assert.equal(body.error, bodies[0].error, "one generic error for every failure");
});

test("repeated token failures lock the door, even for a correct code", async () => {
  const ip = "203.0.113.91";
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await devTokenPOST(devTokenRequest({ code: wrongCode() }, ip));
    assert.equal(response.status, 401);
  }
  const locked = await devTokenPOST(devTokenRequest({ code: totp(DEV_SECRET) }, ip));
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
  // a captured stale one - to the clipboard, with the CL in front,
  // exactly the string the panel shows and the sign-in box wants.
  assert.match(tokenApp, /const copyCode = async \(panel: PanelState\)/);
  assert.match(tokenApp, /navigator\.clipboard\.writeText\(`CL-\$\{panel\.code\}`\)/);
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
// token's 6 digits. (Paul, 2026-12-31: the token gives 6 digits and the
// sign-in box demanded the 8 characters of a CL code — the default form
// formatted his digits as CL-XXXX-XX and refused them before any server
// saw them. The token path is 6 digits everywhere; the 8 lives only in
// the static CL code shape, and that shape keeps working unchanged.)
//
// Paul's second ruling the same day: "make the token aware of the
// preceding CL." The sign-in box is labeled CL-XXXX-XXXX, so the holder
// may type the digits with the CL in front — CL-123456, CL123456,
// CL 123456 — and the door must take them in every shape, under the
// holder's name in its natural forms (full name, or first name alone).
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
  // studio perform, digits agreeing at 6 on both sides.
  const paulResponse = await verifyPOST(verifyRequest({ name: "Paul Iyogun", code: await totpOnDevice(DEV_SECRET) }, "203.0.113.131"));
  assert.equal(paulResponse.status, 200);
  const paulBody = await paulResponse.json();
  assert.equal(paulBody.tier, "developer");
  assert.equal(paulBody.name, "Paul Iyogun");
  assert.match(paulResponse.headers.get("set-cookie") || "", new RegExp(`${SESSION_COOKIE}=`));

  const carineResponse = await verifyPOST(verifyRequest({ name: "Carine Sanadina", code: await totpOnDevice(CARINE_SECRET) }, "203.0.113.132"));
  assert.equal(carineResponse.status, 200);
  const carineBody = await carineResponse.json();
  assert.equal(carineBody.tier, "complimentary");
  assert.equal(carineBody.name, "Carine Sanadina");
});

test("a token code under the other holder's name is refused at the ordinary door", async () => {
  codeStoreJson();
  const paulsCodeWrongName = await verifyPOST(verifyRequest({ name: "Carine Sanadina", code: totp(DEV_SECRET) }, "203.0.113.141"));
  assert.equal(paulsCodeWrongName.status, 401);
  const carinesCodeWrongName = await verifyPOST(verifyRequest({ name: "Paul Iyogun", code: totp(CARINE_SECRET) }, "203.0.113.142"));
  assert.equal(carinesCodeWrongName.status, 401);
});

test("the ordinary door never expects 8 digits from the token, and static codes still rule it", async () => {
  const codes = codeStoreJson();
  const eightDigits = await verifyPOST(verifyRequest({ name: "Paul Iyogun", code: "12345678" }, "203.0.113.151"));
  assert.equal(eightDigits.status, 401, "an 8-digit string is not a token code and not a CL code");
  const paulStatic = await verifyPOST(verifyRequest({ name: "Paul Iyogun", code: codes.paul }, "203.0.113.152"));
  assert.equal(paulStatic.status, 200);
  assert.equal((await paulStatic.json()).tier, "developer");
  const customerStatic = await verifyPOST(verifyRequest({ name: "Casey Customer", code: codes.customer }, "203.0.113.153"));
  assert.equal(customerStatic.status, 200);
  assert.equal((await customerStatic.json()).tier, "paid");
});

test("matchTokenCodeForName binds the 6 digits to their tier's roster name", () => {
  codeStoreJson();
  const at = cleanMoment();
  assert.equal(matchTokenCodeForName("Paul Iyogun", totp(DEV_SECRET, at), at), "developer");
  assert.equal(matchTokenCodeForName("Carine Sanadina", totp(CARINE_SECRET, at), at), "complimentary");
  assert.equal(matchTokenCodeForName("Carine Sanadina", totp(DEV_SECRET, at), at), null, "Paul's code never speaks for Carine's name");
  assert.equal(matchTokenCodeForName("Paul Iyogun", totp(CARINE_SECRET, at), at), null, "Carine's code never speaks for Paul's name");
  assert.equal(matchTokenCodeForName("Paul Iyogun", "12345678", at), null, "8 digits is never the token shape");
  assert.equal(matchTokenCodeForName("Paul Iyogun", `CL-${totp(DEV_SECRET, at)}`, at), "developer", "the preceding CL is forgiven (Paul, 2026-12-31)");
  assert.equal(matchTokenCodeForName("Paul Iyogun", wrongCode(at), at), null);
});

test("matchTokenCodeForName accepts the token code with the preceding CL, in every typed shape", () => {
  codeStoreJson();
  const at = cleanMoment();
  const code = totp(DEV_SECRET, at);
  const shapes = [code, `CL-${code}`, `CL${code}`, `CL ${code}`, `cl-${code}`, `CL-${code.slice(0, 3)} ${code.slice(3)}`];
  for (const typed of shapes) {
    assert.equal(matchTokenCodeForName("Paul Iyogun", typed, at), "developer", `typed as ${typed}`);
  }
  // The CL forms stay bound to the name: Paul's prefixed code under
  // Carine's name still fails, and hers under his.
  assert.equal(matchTokenCodeForName("Carine Sanadina", `CL-${code}`, at), null);
  assert.equal(matchTokenCodeForName("Paul Iyogun", `CL-${totp(CARINE_SECRET, at)}`, at), null);
  // Shapes that are not exactly the token's digits never qualify.
  assert.equal(matchTokenCodeForName("Paul Iyogun", `CL-${code}7`, at), null, "7 digits is not the token shape");
  assert.equal(matchTokenCodeForName("Paul Iyogun", code.slice(0, 5), at), null, "5 digits is not the token shape");
  assert.equal(matchTokenCodeForName("Paul Iyogun", `XX-${code}`, at), null, "a foreign prefix is not the CL");
});

test("matchTokenCodeForName answers to the holder's name in its natural forms", () => {
  codeStoreJson();
  const at = cleanMoment();
  const code = totp(DEV_SECRET, at);
  for (const typed of ["Paul Iyogun", "paul iyogun", "  Paul   Iyogun ", "Paul", "paul"]) {
    assert.equal(matchTokenCodeForName(typed, code, at), "developer", `name typed as ${JSON.stringify(typed)}`);
  }
  const carineCode = totp(CARINE_SECRET, at);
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
  const code = totp(DEV_SECRET, at);
  assert.equal(matchTokenCodeForName("Paul A. K. Iyogun", code, at), "developer");
  assert.equal(matchTokenCodeForName("Paul Iyogun", code, at), "developer");
  assert.equal(matchTokenCodeForName("Paul", code, at), "developer");
});

test("the ordinary door signs the token holder in however the code was typed", async () => {
  codeStoreJson();
  const shapes: [string, (code: string) => string][] = [
    ["bare digits", (code) => code],
    ["CL- in front", (code) => `CL-${code}`],
    ["CL in front, no dash", (code) => `CL${code}`],
    ["CL and a space", (code) => `CL ${code}`],
  ];
  let n = 0;
  for (const [label, shape] of shapes) {
    n += 1;
    const response = await verifyPOST(verifyRequest({ name: "Paul Iyogun", code: shape(totp(DEV_SECRET)) }, `203.0.113.${160 + n}`));
    assert.equal(response.status, 200, label);
    assert.equal((await response.json()).tier, "developer", label);
  }
  // First name alone, with the prefixed code — the way Paul types it.
  // The session still carries the roster name.
  const firstName = await verifyPOST(verifyRequest({ name: "Paul", code: `CL-${totp(DEV_SECRET)}` }, "203.0.113.170"));
  assert.equal(firstName.status, 200);
  const firstNameBody = await firstName.json();
  assert.equal(firstNameBody.tier, "developer");
  assert.equal(firstNameBody.name, "Paul Iyogun");
  // And the prefixed shape under the other holder's name still fails.
  const crossed = await verifyPOST(verifyRequest({ name: "Carine Sanadina", code: `CL-${totp(DEV_SECRET)}` }, "203.0.113.171"));
  assert.equal(crossed.status, 401);
});

test("a static code is verified as a static code, never reinterpreted as a token code", async () => {
  const codes = codeStoreJson();
  const at = cleanMoment();
  assert.equal(matchTokenCodeForName("Paul Iyogun", codes.paul, at), null, "the 8-character static body is not a token code");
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

test("the token presents its code with the CL in front, exactly as the sign-in box wants it", () => {
  // Paul, 2026-12-31: "Token should generate the CL before the number
  // exactly the way the app wants it." The panel renders the code as
  // one string - CL- plus the six digits - and the copy handler hands
  // over that same full string, so what Paul pastes into the sign-in
  // box is what he sees. The digits underneath are the same TOTP the
  // token has always computed; only the presentation changed.
  assert.match(tokenApp, /panel\.code \? `CL-\$\{panel\.code\}` : "······"/);
  assert.match(tokenApp, /navigator\.clipboard\.writeText\(`CL-\$\{panel\.code\}`\)/);
  assert.doesNotMatch(tokenApp, /panel\.code\.slice\(0, 3\)/, "the digits are no longer shown split and bare");
});

test("the ordinary code box keeps the token's digits as digits, with or without the CL", () => {
  // The field no longer dresses a run of digits as CL-XXXX-XX — a
  // token entry in progress (digits, with an optional leading CL) is
  // kept as digits; the submit gate takes the token's digits
  // (tokenDigitsOf) beside the static shape and sends them bare; the
  // help line says so in plain words.
  assert.match(authDialog, /export function tokenDigitsOf/);
  assert.match(authDialog, /tokenDigitsInProgress\(raw\)/);
  assert.match(authDialog, /code: tokenDigits \?\? code/);
  assert.match(authDialog, /6 numbers instead/);
  assert.match(authDialog, /The CL in front is fine too/);
});
