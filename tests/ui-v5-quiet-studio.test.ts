import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const chapterStudio = readFileSync(new URL("../components/ChapterStudio.tsx", import.meta.url), "utf8");
const authDialog = readFileSync(new URL("../components/AuthDialog.tsx", import.meta.url), "utf8");
const authorWorkspace = readFileSync(new URL("../components/AuthorWorkspace.tsx", import.meta.url), "utf8");

/* The v5 layer must come after the v4 layer so its rules win. */
const v5 = css.slice(css.indexOf("UI v5: The Quiet Studio"));

test("UI v5 is the final theme layer", () => {
  assert.ok(css.indexOf("UI v5: The Quiet Studio") > css.indexOf("UI v4: Two grounds"), "v5 layer follows v4");
});

test("primary buttons are flat navy; the gold gradient survives nowhere as a button", () => {
  assert.match(v5, /\.primary-button\{background:var\(--v4-navy-800\)/);
  assert.match(v5, /\.studio2-top-actions \.studio2-export\{background:var\(--v4-ivory\)/);
  assert.match(v5, /\.studio2-lens-switch button\.active\{background:var\(--v4-ivory\)/);
  assert.doesNotMatch(v5, /studio2-ai-primary\{[^}]*linear-gradient/);
});

test("the sidebar is an ivory rail with a gold active marker", () => {
  assert.match(v5, /\.app-sidebar\{background:var\(--v4-ivory\)/);
  assert.match(v5, /\.app-nav>button\.active\{[^}]*inset 3px 0 0 var\(--v4-gold-deep\)/);
  assert.match(v5, /\.app-brand small\{display:none\}/);
});

test("the brand is stated once on the workspace: no eyebrow repeat", () => {
  assert.doesNotMatch(authorWorkspace, /ws-eyebrow/);
});

test("the manuscript starts the studio: no progress pill, no status noise", () => {
  assert.doesNotMatch(chapterStudio, /studio2-pill"/);
  assert.doesNotMatch(chapterStudio, /Words in chapter/);
  assert.match(chapterStudio, /studio2-checks-card/);
  assert.match(chapterStudio, /Originality clear/);
});

test("chapter length state is shown once in the tree and once on the paper", () => {
  assert.doesNotMatch(chapterStudio, /chapterStatusLabel/);
});

test("the sign-in door keeps the only gold button and the short code row", () => {
  assert.match(v5, /\.auth-submit\{background:var\(--v4-gold\)/);
  assert.match(v5, /\.auth-dialog::before\{[^}]*var\(--v4-rings\)/);
  assert.match(authDialog, /<p>No code yet\?<\/p>/);
  assert.doesNotMatch(authDialog, /Working without a code is fine too/);
});

test("beta feedback rests in flow at the foot of the page, never floating", () => {
  assert.match(v5, /\.feedback-launcher\{position:static/);
});

test("on phones the studio chapter chips are gone and the panes bar carries navigation", () => {
  assert.match(v5, /@media\(max-width:820px\)[\s\S]*?\.studio2-chips\{display:none\}/);
  assert.match(v5, /@media\(max-width:820px\)[\s\S]*?\.studio2-mobile-panes\{display:flex/);
  assert.match(v5, /@media\(max-width:820px\)[\s\S]*?\.app-tabbar\{background:var\(--v4-ivory\)/);
});
