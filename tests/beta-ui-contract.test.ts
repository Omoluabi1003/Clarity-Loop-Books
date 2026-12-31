import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const workspace = readFileSync(new URL("../components/AuthorWorkspace.tsx", import.meta.url), "utf8");
const studio = readFileSync(new URL("../components/StudioDirectory.tsx", import.meta.url), "utf8");
const shell = readFileSync(new URL("../components/BookStudio.tsx", import.meta.url), "utf8");
const environmentExample = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
const packageManifest = readFileSync(new URL("../package.json", import.meta.url), "utf8");

test("primary beta calls to action remain connected to real handlers", () => {
  assert.match(workspace, /Create New Book<\/button>/);
  assert.match(workspace, /className="blank-book" onClick=\{\(\) => onCreate\(\)\}/);
  assert.match(workspace, /<CreationPathSelector onSelect=\{onCreatePath\}/);
  assert.match(studio, /onClick=\{\(\) => openModule\(item\.id\)\}/);
  assert.match(studio, /onClick=\{\(\) => runRoute\(route\)\}/);
  assert.doesNotMatch(studio, /Workspace ready|Coming in the next release/);
});

test("code sign-in and sign-out stay available, and the fake local accounts are gone", () => {
  assert.match(shell, /onClick=\{\(\) => openSignIn\(\)\}/);
  assert.match(shell, /onClick=\{signOut\}/);
  assert.match(shell, /signOutOfCodeSession/);
  assert.doesNotMatch(shell, /AUTH_SESSION_KEY|AUTH_ACCOUNTS_KEY|openAuth\(/);
});

test("the no-payment beta has no Stripe dependency or key requirement", () => {
  assert.doesNotMatch(packageManifest, /stripe/i);
  assert.doesNotMatch(environmentExample, /stripe|publishable.key|secret.key/i);
});
