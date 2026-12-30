// Mint a Clarity Loop translation code record for CLARITY_TRANSLATION_CODES_JSON.
//
// Usage:
//   node scripts/generate-translation-code.mjs --name "Customer Name" --tier standard
//   node scripts/generate-translation-code.mjs --name "Customer Name" --tier standard --book-id <book id> --book-title "Book Title" --language fr --language-name "French"
//   node scripts/generate-translation-code.mjs --name "Paul Iyogun" --tier developer --code TR-XXXX-XXXX
//
// Tiers: developer (unlimited books and languages, no expiry) and
// standard (one book, one language, bound through --book-id and
// --language at issue time, or bound later by the operator after the
// first-use entry appears in the audit log). Options: --expires
// <ISO date> sets an expiry; developer codes normally take none.
//
// What it prints: the plaintext code ONCE (new codes only; with
// --code the operator supplied the code, so it is never echoed), and
// the hashed record as JSON. Paste the record into the
// CLARITY_TRANSLATION_CODES_JSON array in Vercel production,
// redeploy, and keep the plaintext only in the private roster file.
// The record holds a salt, a scrypt hash and a SHA-256 lookup
// fingerprint, never the plaintext. This script stores nothing and
// sends nothing.

import { createHash, randomBytes, scryptSync } from "node:crypto";

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I/L to misread

function normalizeTranslationCode(code) {
  const compact = code.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^TR/, "");
  return compact.length === 8 ? `TR-${compact.slice(0, 4)}-${compact.slice(4)}` : compact;
}

function generateTranslationCode() {
  const pick = () => ALPHABET[randomBytes(1)[0] % ALPHABET.length];
  const group = () => Array.from({ length: 4 }, pick).join("");
  return `TR-${group()}-${group()}`;
}

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const holder = argValue("--name")?.trim().replace(/\s+/g, " ");
const tier = argValue("--tier");
const suppliedCode = argValue("--code");
const expiresAt = argValue("--expires") ?? null;
const boundBookId = argValue("--book-id") ?? null;
const boundBookTitle = argValue("--book-title") ?? null;
const boundLanguage = argValue("--language") ?? null;
const boundLanguageName = argValue("--language-name") ?? null;

if (!holder || (tier !== "developer" && tier !== "standard")) {
  console.error("Usage: node scripts/generate-translation-code.mjs --name \"Customer Name\" --tier developer|standard [--code TR-XXXX-XXXX] [--expires <ISO date>] [--book-id <id> --book-title \"Title\" --language <code> --language-name \"Language\"]");
  process.exit(1);
}
if (expiresAt && Number.isNaN(new Date(expiresAt).getTime())) {
  console.error("--expires must be a valid ISO date.");
  process.exit(1);
}
if (tier === "developer" && (boundBookId || boundLanguage)) {
  console.error("Developer codes are never bound to one book or language. Drop --book-id and --language.");
  process.exit(1);
}
if ((boundBookId && !boundLanguage) || (!boundBookId && boundLanguage)) {
  console.error("Bind both the book and the language, or neither: pass --book-id with --language, or drop both and bind after first use.");
  process.exit(1);
}

const code = suppliedCode ? normalizeTranslationCode(suppliedCode) : generateTranslationCode();
if (!/^TR-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) {
  console.error("The supplied code does not have the TR-XXXX-XXXX shape.");
  process.exit(1);
}

const salt = randomBytes(16).toString("hex");
const record = {
  holder,
  tier,
  salt,
  hash: scryptSync(code, salt, 64).toString("hex"),
  lookup: createHash("sha256").update(code).digest("hex"),
  expiresAt,
  status: "active",
  boundBookId,
  boundBookTitle,
  boundLanguage,
  boundLanguageName,
};

if (!suppliedCode) console.log(`Translation code for ${holder} (give this to the customer, keep it in the private roster only): ${code}`);
console.log("Record to add to the CLARITY_TRANSLATION_CODES_JSON array:");
console.log(JSON.stringify(record));
