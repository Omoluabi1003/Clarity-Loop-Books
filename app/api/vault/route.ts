import { NextResponse } from "next/server";
import { sessionFromRequest } from "@/lib/code-auth";
import { rateLimited, readJsonCapped } from "@/lib/request-guard";
import { VaultError, getVaultService } from "@/lib/vault";
import { isRecord } from "@/lib/validate";

export const runtime = "nodejs";

// The Author's Vault, status and save. Identity comes only from the
// signed session cookie; there is no author parameter, so a request can
// only ever touch the signed-in author's own books. When the Vault is
// not configured on the server, GET says so plainly (enabled: false)
// and PUT refuses with the same plain words, so the app can be honest
// that books are staying on the device.

export async function GET(request: Request) {
  const service = getVaultService();
  const session = sessionFromRequest(request);
  if (!service.enabled) {
    return NextResponse.json({ enabled: false, signedIn: Boolean(session), encrypted: false, count: 0, lastBackupAt: null, books: [] });
  }
  if (!session) {
    return NextResponse.json({ enabled: true, signedIn: false, encrypted: service.encrypted, count: 0, lastBackupAt: null, books: [] });
  }
  try {
    const status = await service.status(session);
    return NextResponse.json({ signedIn: true, ...status });
  } catch (error) {
    if (error instanceof VaultError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "The Vault could not be read just now." }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  const limited = rateLimited(request, "vault-save", 60);
  if (limited) return limited;
  const service = getVaultService();
  if (!service.enabled) {
    return NextResponse.json({ error: "The Author's Vault is not switched on yet, so this book stays on this device only." }, { status: 503 });
  }
  const session = sessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ error: "Sign in with your code first. The Vault only backs up books for the author who is signed in." }, { status: 401 });
  }
  const parsed = await readJsonCapped<unknown>(request, 9_500_000);
  if (parsed instanceof NextResponse) return parsed;
  if (!isRecord(parsed) || !("book" in parsed)) {
    return NextResponse.json({ error: "That was not a book. Nothing was backed up." }, { status: 400 });
  }
  try {
    const meta = await service.saveBook(session, parsed.book);
    return NextResponse.json({ ok: true, book: meta });
  } catch (error) {
    if (error instanceof VaultError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "The backup did not go through. Your book is still safe on this device." }, { status: 500 });
  }
}
