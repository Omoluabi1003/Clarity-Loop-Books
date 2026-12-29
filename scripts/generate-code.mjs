// Issue a Clarity Loop author code. This is the roster tool: it mints a
// code through the same rules as lib/code-auth.ts (CL-XXXX-XXXX from an
// unambiguous alphabet, per-code random salt, scrypt hash) and prints
// the plaintext code ONCE, plus the JSON record to add to the
// CLARITY_CODES_JSON environment variable in Vercel. The plaintext is
// never stored by the app; keep it in the secure roster file only.
//
// Usage:
//   node scripts/generate-code.mjs "Author Name" paid [YYYY-MM-DD]
//   node scripts/generate-code.mjs "Paul Iyogun" developer
//   node scripts/generate-code.mjs "Carine Sanadina" complimentary
//
// Tiers: paid (12 months by default when no date is given), developer
// and complimentary (never expire unless a date is given).

import { randomBytes, scryptSync } from "node:crypto";

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const pick = () => ALPHABET[randomBytes(1)[0] % ALPHABET.length];
const group = () => Array.from({ length: 4 }, pick).join("");

const [name, tier, expiryArg] = process.argv.slice(2);
if (!name || !["paid", "developer", "complimentary"].includes(tier || "")) {
  console.error('Usage: node scripts/generate-code.mjs "Author Name" paid|developer|complimentary [YYYY-MM-DD]');
  process.exit(1);
}

let expiresAt = null;
if (expiryArg) {
  expiresAt = new Date(`${expiryArg}T23:59:59.999Z`).toISOString();
} else if (tier === "paid") {
  const year = new Date();
  year.setFullYear(year.getFullYear() + 1);
  expiresAt = year.toISOString();
}

const code = `CL-${group()}-${group()}`;
const salt = randomBytes(16).toString("hex");
const hash = scryptSync(code, salt, 64).toString("hex");
const record = {
  name: name.trim().replace(/\s+/g, " ").toLowerCase(),
  displayName: name.trim().replace(/\s+/g, " "),
  salt,
  hash,
  tier,
  expiresAt,
  status: "active",
};

console.log(`Code for ${record.displayName} (keep this in the secure roster only):`);
console.log(code);
console.log("\nAdd this record to the CLARITY_CODES_JSON array in Vercel:");
console.log(JSON.stringify(record));
