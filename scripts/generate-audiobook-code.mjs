// Mint a Clarity Loop audiobook code record for CLARITY_AUDIOBOOK_CODES_JSON.
//
// Usage:
//   node scripts/generate-audiobook-code.mjs --name "Customer Name" --tier standard
//   node scripts/generate-audiobook-code.mjs --name "Customer Name" --tier standard --book-id <book id> --book-title "Book Title"
//   node scripts/generate-audiobook-code.mjs --name "Paul Iyogun" --tier developer --code AB-XXXX-XXXX
//
// Tiers: developer (unlimited books, no expiry) and standard (one
// book, bound through --book-id at issue time, or bound later by the
// operator after the first-use entry appears in the audit log).
// Options: --expires <ISO date> sets an expiry; developer codes
// normally take none.
//
// What it prints: the plaintext code ONCE (new codes only; with
// --code the operator supplied the code, so it is never echoed), and
// the hashed record as JSON. Paste the record into the
// CLARITY_AUDIOBOOK_CODES_JSON array in Vercel production, redeploy,
// and keep the plaintext only in the private roster file. The record
// holds a salt, a scrypt hash and a SHA-256 lookup fingerprint, never
// the plaintext. This script stores nothing and sends nothing.

import { createHash, randomBytes, scryptSync } from "node:crypto";

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I/L to misread

function normalizeAudiobookCode(code) {
  const compact = code.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^AB/, "");
  return compact.length === 8 ? `AB-${compact.slice(0, 4)}-${compact.slice(4)}` : compact;
}

function generateAudiobookCode() {
  const pick = () => ALPHABET[randomBytes(1)[0] % ALPHABET.length];
  const group = () => Array.from({ length: 4 }, pick).join("");
  return `AB-${group()}-${group()}`;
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

if (!holder || (tier !== "developer" && tier !== "standard")) {
  console.error("Usage: node scripts/generate-audiobook-code.mjs --name \"Customer Name\" --tier developer|standard [--code AB-XXXX-XXXX] [--expires <ISO date>] [--book-id <id> --book-title \"Title\"]");
  process.exit(1);
}
if (expiresAt && Number.isNaN(new Date(expiresAt).getTime())) {
  console.error("--expires must be a valid ISO date.");
  process.exit(1);
}
if (boundBookId && tier === "developer") {
  console.error("Developer codes are never bound to one book. Drop --book-id.");
  process.exit(1);
}

const code = suppliedCode ? normalizeAudiobookCode(suppliedCode) : generateAudiobookCode();
if (!/^AB-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) {
  console.error("The supplied code does not have the AB-XXXX-XXXX shape.");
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
};

if (!suppliedCode) console.log(`Audiobook code for ${holder} (give this to the customer, keep it in the private roster only): ${code}`);
console.log("Record to add to the CLARITY_AUDIOBOOK_CODES_JSON array:");
console.log(JSON.stringify(record));
