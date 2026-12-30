# Export fonts

Full font programs embedded whole into exported PDFs by
`lib/export-renderers.ts`. Subset font files must not be used here: a
subset file only holds the characters in its range, and any character
outside it renders as a hollow box.

All fonts are Noto fonts from Google, licensed under the SIL Open Font
License, Version 1.1 (see OFL.txt). Files were taken from the
@expo-google-fonts packages, which ship the static Google Fonts builds:

- NotoSerif-Regular: @expo-google-fonts/noto-serif
- NotoSerif-Bold: @expo-google-fonts/noto-serif
- NotoSans-Bold: @expo-google-fonts/noto-sans
- NotoSansArabic-Regular: @expo-google-fonts/noto-sans-arabic
- NotoSansSC-Regular: @expo-google-fonts/noto-sans-sc (CFF OpenType
  program in a .ttf wrapper; it is large because it carries the full
  simplified Chinese glyph set)

Each font program is stored as base64 text chunks in `data/`, split so
no single file is larger than about 600 KB of text, and joined back
into a data URL by the module beside this README that carries the
font's name. The renderer decodes that data URL into the exact
original font bytes at load time; tests/font-data.test.ts pins the
SHA-256 of the decoded bytes to the original programs, so a damaged
chunk fails the test suite instead of a reader's book.
