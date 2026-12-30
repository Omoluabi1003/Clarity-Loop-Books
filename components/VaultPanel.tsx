"use client";

import { ShieldCheck } from "@/lib/icons";
import type { VaultStatusResponse } from "@/lib/vault-client";

export type VaultBackupState =
  | { kind: "idle" }
  | { kind: "backing-up" }
  | { kind: "backed-up"; at: string }
  | { kind: "failed"; message: string };

interface Props {
  /** Null means the check itself could not be completed. */
  status: VaultStatusResponse | null;
  signedIn: boolean;
  backupState: VaultBackupState;
  restoring: boolean;
  onRestore: () => void;
}

function backupTime(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

// The Author's Vault panel. It always tells the truth about where the
// author's books live: only on this device, or backed up in the Vault
// under their code, and when the last backup landed.
export function VaultPanel({ status, signedIn, backupState, restoring, onRestore }: Props) {
  return (
    <section className="vault-panel" aria-label="Author's Vault">
      <div className="vault-panel-head">
        <span className="vault-panel-icon"><ShieldCheck size={20} /></span>
        <div>
          <h2>Author&rsquo;s Vault</h2>
          <p className="vault-panel-sub">A server backup of your books, tied to your code.</p>
        </div>
      </div>

      {status === null && (
        <p>The Vault could not be checked just now. Your books are saved on this device, and the check will run again when the studio reloads.</p>
      )}

      {status !== null && !status.enabled && (
        <>
          <p><strong>The Vault is not switched on yet.</strong> For now, your books live only on this device, in this browser.</p>
          <p>If this browser is cleared, or this device is lost, the books go with it. When the Vault is switched on, signing in with your code backs your books up to the server, and signing in on a new device offers them back to you.</p>
        </>
      )}

      {status !== null && status.enabled && !signedIn && (
        <p>The Vault is on. Sign in with your code and your books are backed up under your name. Sign in on a new device and your backed-up books are offered back to you there.</p>
      )}

      {status !== null && status.enabled && signedIn && (
        <>
          <p>
            <strong>The Vault is on.</strong>{" "}
            {status.count === 0
              ? "No books are backed up yet. Your next save starts the first backup."
              : `${status.count} ${status.count === 1 ? "book is" : "books are"} backed up.${status.lastBackupAt ? ` Last backup ${backupTime(status.lastBackupAt)}.` : ""}`}
          </p>
          <p>{status.encrypted
            ? "Your book text is stored encrypted, so the storage server holds scrambled text, not your manuscript."
            : "Your book text is stored as plain text on the Vault server. Titles and dates are listed; the full text opens only for you."}</p>
          {backupState.kind === "backing-up" && <p className="vault-panel-state" role="status">Backing up to the Vault...</p>}
          {backupState.kind === "backed-up" && <p className="vault-panel-state" role="status">Backed up {backupTime(backupState.at)}.</p>}
          {backupState.kind === "failed" && <p className="vault-panel-state vault-panel-failed" role="alert">{backupState.message}</p>}
          <div className="vault-panel-actions">
            <button type="button" className="secondary-button" onClick={onRestore} disabled={restoring || status.count === 0}>
              {restoring ? "Restoring..." : "Restore my books from the Vault"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
