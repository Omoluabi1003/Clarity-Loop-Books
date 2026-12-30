import { readCoverArtFile } from "@/lib/cover-art-files";

/* Serves the app's first-party cover artwork at /cover-art/<file>.jpg.
   The images live in the repository as base64 text (see
   lib/cover-art-files.ts); this route is their public face, with a
   long cache lifetime because a file's name never changes its picture. */

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const data = await readCoverArtFile(file);
  if (!data) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
