import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const bookStudio = readFileSync(new URL("../components/BookStudio.tsx", import.meta.url), "utf8");

const mobileBlock = css.slice(css.indexOf("@media(max-width:820px){\n  .app-layout"));

test("mobile workspace navigation is not a horizontal scrolling strip", () => {
  assert.doesNotMatch(mobileBlock, /\.app-nav\{flex-direction:row/);
  assert.doesNotMatch(mobileBlock, /\.app-nav\{[^}]*overflow-x:auto/);
  assert.match(mobileBlock, /\.app-nav\{display:none\}/);
});

test("the mobile sidebar becomes a slim header with a menu button", () => {
  assert.match(mobileBlock, /\.app-sidebar\{[^}]*flex-direction:row[^}]*justify-content:space-between/);
  assert.match(mobileBlock, /\.nav-drawer-button\{display:grid\}/);
  assert.match(bookStudio, /className="nav-drawer-button"/);
  assert.match(bookStudio, /aria-controls="primary-navigation"/);
});

test("the open mobile navigation is a left drawer with full, tappable items", () => {
  assert.match(mobileBlock, /\.app-nav\.open\{[^}]*position:fixed[^}]*left:0/);
  assert.match(mobileBlock, /\.app-nav\.open\{[^}]*width:min\(280px,80vw\)/);
  assert.match(mobileBlock, /\.app-nav\.open\{[^}]*flex-direction:column/);
  assert.match(mobileBlock, /\.app-nav\.open>button,\.app-nav\.open \.app-nav-link\{[^}]*min-height:44px[^}]*white-space:normal/);
});

test("the drawer closes from its backdrop, its close button and Escape", () => {
  assert.match(bookStudio, /className="app-nav-backdrop"/);
  assert.match(bookStudio, /className="app-nav-drawer-head"/);
  assert.match(bookStudio, /event\.key === "Escape"\) setMobileMenu\(false\)/);
  assert.match(mobileBlock, /\.app-nav-backdrop\{display:block;position:fixed/);
});

test("desktop keeps the sidebar exactly as a sidebar", () => {
  assert.match(css, /\.app-layout\{display:grid;grid-template-columns:232px minmax\(0,1fr\)/);
  assert.match(css, /\.nav-drawer-button\{display:none/);
  assert.match(css, /\.app-nav-backdrop\{display:none\}/);
});
