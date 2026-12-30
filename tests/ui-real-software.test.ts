import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const layout = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const shell = readFileSync(new URL("../components/BookStudio.tsx", import.meta.url), "utf8");
const workspace = readFileSync(new URL("../components/AuthorWorkspace.tsx", import.meta.url), "utf8");

test("the UI uses a real type system instead of browser default fonts", () => {
  for (const weight of ["400", "500", "600", "700"]) {
    assert.match(layout, new RegExp(`@fontsource/noto-sans/${weight}\\.css`));
  }
  assert.match(css, /body\{font-family:"Noto Sans"/);
});

test("the product opens into an app shell with a sidebar and top bar", () => {
  assert.match(shell, /className="app-layout"/);
  assert.match(shell, /className="app-sidebar"/);
  assert.match(shell, /className="app-topbar"/);
  assert.match(shell, /className="app-search"/);
  assert.match(shell, /placeholder="Search books"/);
  assert.match(shell, /searchQuery=\{bookQuery\}/);
});

test("the workspace home is a working surface, not a landing page", () => {
  assert.doesNotMatch(workspace, /studio-hero|final-cta|method-section|workflow-strip/);
  assert.doesNotMatch(workspace, /HeroBookDemo|EngineeringShowcase|PublishingPack|AuthorOperatingSystem/);
  assert.match(workspace, /className="ws-continue"/);
  assert.match(workspace, /className="ws-stats"/);
  assert.match(workspace, /className="books-list"/);
  assert.match(workspace, /Chapters drafted/);
  assert.match(workspace, /Words written/);
});

test("the final theme layer flattens decorative chrome", () => {
  assert.match(css, /Real software theme/);
  assert.match(css, /\.app-shell::before,\s*\.app-shell::after\{display:none!important\}/);
  assert.match(css, /\.app-layout\{display:grid;grid-template-columns:264px minmax\(0,1fr\)/);
  assert.match(css, /\.app-sidebar\{position:sticky;top:0;height:100vh/);
  assert.match(css, /\.modal-backdrop\{backdrop-filter:none/);
});
