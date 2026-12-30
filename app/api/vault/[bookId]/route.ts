import { NextResponse } from "next/server";
import { sessionFromRequest } from "@/lib/code-auth";
import { rateLimited } from "@/lib/request-guard";
import { VaultError, getVaultService } from "@/lib/vault";

export const runtime = "nodejs";

// One book in the Author's Vault: load it, or remove it. The book id
// comes from the URL; the author comes only from the signed session
// cookie, so asking for another author's book id answers "not in your
// Vault", never their book.

export async function GET(request: Request, { params }: { params: Promise<{ bookId: string }> }) {
  const limited = rateLimited(request, "vault-load", 60);
  if (limited) return limited;
  const service = getVaultService();
  if (!service.enabled) {
    return NextResponse.json({ error: "The Author's Vault is not switched on yet." }, { status: 503 });
  }
  const session = sessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ error: "Sign in with your code first. The Vault only opens for the author who is signed in." }, { status: 401 });
  }
  const { bookId } = await params;
  try {
    const book = await service.loadBook(session, bookId);
    return NextResponse.json({ book });
  } catch (error) {
    if (error instanceof VaultError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "That backup could not be opened. The copy on this device is untouched." }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ bookId: string }> }) {
  const limited = rateLimited(request, "vault-delete", 30);
  if (limited) return limited;
  const service = getVaultService();
  if (!service.enabled) {
    return NextResponse.json({ error: "The Author's Vault is not switched on yet." }, { status: 503 });
  }
  const session = sessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ error: "Sign in with your code first. The Vault only opens for the author who is signed in." }, { status: 401 });
  }
  const { bookId } = await params;
  try {
    const removed = await service.deleteBook(session, bookId);
    if (!removed) return NextResponse.json({ error: "That book is not in your Vault." }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof VaultError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "The Vault copy could not be removed just now." }, { status: 500 });
  }
}
