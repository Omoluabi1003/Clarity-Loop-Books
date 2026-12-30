// The Author's Vault reference storage server.
//
// A zero-dependency Node server that implements the Vault document
// contract the app's HttpVaultStore speaks:
//
//   GET    /authors/{authorKey}/books           -> { books: [meta, ...] }
//   GET    /authors/{authorKey}/books/{bookId}  -> record | 404
//   PUT    /authors/{authorKey}/books/{bookId}  -> the stored record
//   DELETE /authors/{authorKey}/books/{bookId}  -> { deleted: true } | 404
//
// Every request needs "Authorization: Bearer <VAULT_SERVER_TOKEN>".
// Records are kept in one JSON file on disk (VAULT_SERVER_FILE,
// default ./vault-data.json). Book payloads arrive already encrypted
// when the app has VAULT_ENCRYPTION_KEY set, so this server stores
// ciphertext, not manuscripts.
//
// Run it on any small always-on host, for example an Oracle Always
// Free instance, behind HTTPS:
//
//   VAULT_SERVER_TOKEN=<a long random secret> \
//   VAULT_SERVER_FILE=/var/lib/clarity-vault/vault-data.json \
//   PORT=8787 node scripts/vault-server.mjs
//
// Then point the app at it with VAULT_STORE_URL and VAULT_STORE_TOKEN.
// Nightly backup of the data file is one cron line copying
// VAULT_SERVER_FILE somewhere safe; the file is the whole Vault.

import { createServer } from "node:http";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { timingSafeEqual } from "node:crypto";

const TOKEN = process.env.VAULT_SERVER_TOKEN || "";
const FILE = process.env.VAULT_SERVER_FILE || "./vault-data.json";
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "0.0.0.0";
const MAX_BODY = 12 * 1024 * 1024;

if (!TOKEN) {
  console.error("VAULT_SERVER_TOKEN is required. Refusing to start an open Vault.");
  process.exit(1);
}

let shape = { authors: {} };
try {
  const parsed = JSON.parse(await readFile(FILE, "utf8"));
  if (parsed && typeof parsed === "object" && parsed.authors && typeof parsed.authors === "object") shape = parsed;
} catch {
  // First run: an empty Vault.
}

let writeChain = Promise.resolve();
function persist() {
  writeChain = writeChain.then(async () => {
    await mkdir(dirname(FILE), { recursive: true });
    const temp = `${FILE}.tmp-${process.pid}`;
    await writeFile(temp, JSON.stringify(shape), "utf8");
    await rename(temp, FILE);
  });
  return writeChain;
}

function authorized(request) {
  const header = request.headers.authorization || "";
  const given = Buffer.from(header.replace(/^Bearer\s+/i, ""));
  const wanted = Buffer.from(TOKEN);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

function send(response, status, body) {
  const text = JSON.stringify(body);
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(text);
}

function metaOf(record) {
  const { payload, ...meta } = record;
  void payload;
  return meta;
}

function isRecord(value) {
  return Boolean(value) && typeof value === "object"
    && typeof value.bookId === "string"
    && typeof value.title === "string"
    && typeof value.updatedAt === "string"
    && typeof value.savedAt === "string"
    && typeof value.chapters === "number"
    && typeof value.words === "number"
    && typeof value.payload === "string";
}

const server = createServer(async (request, response) => {
  try {
    if (!authorized(request)) return send(response, 401, { error: "Unauthorized" });
    const url = new URL(request.url || "/", "http://localhost");
    const parts = url.pathname.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
    if (parts[0] !== "authors" || parts.length < 3 || parts[2] !== "books") {
      return send(response, 404, { error: "Not found" });
    }
    const authorKey = parts[1];
    const bookId = parts[3];
    if (!shape.authors[authorKey]) shape.authors[authorKey] = {};
    const books = shape.authors[authorKey];

    if (request.method === "GET" && parts.length === 3) {
      const list = Object.values(books).sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt))).map(metaOf);
      return send(response, 200, { books: list });
    }
    if (request.method === "GET" && parts.length === 4) {
      const record = books[bookId];
      return record ? send(response, 200, record) : send(response, 404, { error: "Not found" });
    }
    if (request.method === "PUT" && parts.length === 4) {
      let raw = "";
      let tooLarge = false;
      for await (const chunk of request) {
        raw += chunk;
        if (raw.length > MAX_BODY) { tooLarge = true; break; }
      }
      if (tooLarge) return send(response, 413, { error: "Body too large" });
      let record;
      try { record = JSON.parse(raw); } catch { return send(response, 400, { error: "Invalid JSON" }); }
      if (!isRecord(record) || record.bookId !== bookId) return send(response, 400, { error: "Invalid record" });
      books[bookId] = record;
      await persist();
      return send(response, 200, record);
    }
    if (request.method === "DELETE" && parts.length === 4) {
      if (!books[bookId]) return send(response, 404, { error: "Not found" });
      delete books[bookId];
      await persist();
      return send(response, 200, { deleted: true });
    }
    return send(response, 405, { error: "Method not allowed" });
  } catch {
    return send(response, 500, { error: "Server error" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Clarity Loop Vault server listening on ${HOST}:${PORT}, data file ${FILE}`);
});
