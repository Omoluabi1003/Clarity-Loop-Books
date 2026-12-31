import type { StudioStorageLike } from "./persistence";

// Where the author left off, remembered on this device only: the open
// book, the studio view they were in, and the chapter they were reading.
// Reopening the app returns them to that place instead of always landing
// on the Workspace (audit item B6). This is a device convenience, not
// account data: it lives under its own storage key, separate from the
// saved library, and a value that cannot be read is treated as "no
// remembered place" rather than an error.

export const LAST_POSITION_KEY = "clarity-loop-last-position-v1";

export type LastPositionView = "blueprint" | "chapters" | "author_success" | "well";

export interface LastPosition {
  bookId: string;
  view: LastPositionView;
  chapterId?: string;
}

const VIEWS: readonly string[] = ["blueprint", "chapters", "author_success", "well"];

export function saveLastPosition(storage: StudioStorageLike, position: LastPosition): void {
  try {
    storage.setItem(LAST_POSITION_KEY, JSON.stringify(position));
  } catch {
    /* remembering a place is best effort; a full device must not break writing */
  }
}

export function loadLastPosition(storage: StudioStorageLike): LastPosition | null {
  let raw: string | null = null;
  try {
    raw = storage.getItem(LAST_POSITION_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<LastPosition>;
    if (typeof parsed.bookId !== "string" || !parsed.bookId) return null;
    if (typeof parsed.view !== "string" || !VIEWS.includes(parsed.view)) return null;
    return {
      bookId: parsed.bookId,
      view: parsed.view as LastPositionView,
      ...(typeof parsed.chapterId === "string" && parsed.chapterId ? { chapterId: parsed.chapterId } : {}),
    };
  } catch {
    return null;
  }
}

export function clearLastPosition(storage: StudioStorageLike): void {
  try {
    storage.removeItem(LAST_POSITION_KEY);
  } catch {
    /* best effort, same as saving */
  }
}
