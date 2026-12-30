import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import notoSansBoldDataUrl from "../lib/fonts/NotoSans-Bold";
import notoSansArabicDataUrl from "../lib/fonts/NotoSansArabic-Regular";
import notoSansScDataUrl from "../lib/fonts/NotoSansSC-Regular";
import notoSerifBoldDataUrl from "../lib/fonts/NotoSerif-Bold";
import notoSerifRegularDataUrl from "../lib/fonts/NotoSerif-Regular";

// The export fonts travel as base64 text chunks under lib/fonts/data so
// they can move through any file route. These hashes are the SHA-256 of
// the original font programs; if a single character of a chunk changes,
// the decoded bytes change and this test fails.
const EXPECTED_SHA256: Record<string, string> = {
  "NotoSans-Bold": "5528f4642755845dfc1f7ffff10d1e3887bc9f66d19d6b3ec8ec8d7e58c94c5e",
  "NotoSansArabic-Regular": "90f50de40af560ad55f2fcf460af8205f842b534b057bd8b8bcf7d3e10d3223a",
  "NotoSansSC-Regular": "a2b93e6c2db05d6bbbf6f27d413ec73269735b7b679019c8a5aa9670ff0ffbf2",
  "NotoSerif-Bold": "778975594a4e59f2f6e729db2f91621616ede5272f8f9336af47ea599f6a688b",
  "NotoSerif-Regular": "66ae3fbc3c52acb658c1594b93a281f3a8e5c8ddefb22be819f90109c115a485",
};

const FONTS: Record<string, string> = {
  "NotoSans-Bold": notoSansBoldDataUrl,
  "NotoSansArabic-Regular": notoSansArabicDataUrl,
  "NotoSansSC-Regular": notoSansScDataUrl,
  "NotoSerif-Bold": notoSerifBoldDataUrl,
  "NotoSerif-Regular": notoSerifRegularDataUrl,
};

for (const [name, dataUrl] of Object.entries(FONTS)) {
  test(`font data for ${name} decodes to the exact original font bytes`, () => {
    assert.ok(dataUrl.startsWith("data:font/ttf;base64,"), `${name} should arrive as a ttf data URL`);
    const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
    const digest = createHash("sha256").update(bytes).digest("hex");
    assert.equal(digest, EXPECTED_SHA256[name], `${name} decoded bytes differ from the original font program`);
  });
}
