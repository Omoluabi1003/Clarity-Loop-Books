import { readFile } from "node:fs/promises";
import { join } from "node:path";

/* The first-party cover artwork (the Cover Studio gallery pieces and
   the studio sample's composed cover) is generated artwork made for
   this studio, recorded piece by piece in public/covers/CREDITS.md.
   This project's tooling moves text, not binaries. The images therefore
   live in the repository as base64 text under cover-art-src/, and this
   reader is the one doorway back to the real bytes: the cover-art
   route serves them to the browser, and the export renderers place
   them in PDF and DOCX files. The file-name pattern is strict (plain
   names, .jpg only) so no caller can point the reader anywhere else. */

export const COVER_ART_FILE_PATTERN = /^[\w.-]+\.jpg$/;

export async function readCoverArtFile(fileName: string): Promise<Buffer | null> {
  if (!COVER_ART_FILE_PATTERN.test(fileName)) return null;
  try {
    const encoded = await readFile(join(process.cwd(), "cover-art-src", `${fileName}.b64`), "utf8");
    const data = Buffer.from(encoded.replace(/\s/g, ""), "base64");
    if (data[0] !== 0xff || data[1] !== 0xd8) return null;
    return data;
  } catch {
    return null;
  }
}
