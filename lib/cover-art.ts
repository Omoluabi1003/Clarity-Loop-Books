// Server-only cover art generation. Imported only by app/api/cover-art,
// never by client components. Reads GEMINI_API_KEY from the server
// environment, the same key the writing brain uses, and calls the Gemini
// image models. Returns null on any total failure (no key, quota, network,
// error status, no image in the reply) so the route can answer honestly
// that cover art is not available yet instead of inventing artwork.

import { COVER_ART_MODELS, COVER_CANDIDATE_LIMIT } from "./cover-prompt";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const DEFAULT_TIMEOUT_MS = 90_000;

export interface CoverArtOptions {
  fetchFn?: typeof fetch;
  apiKey?: string;
  timeoutMs?: number;
  candidates?: number;
}

export interface CoverArtResult {
  /** Candidate covers as data URLs, ready to store or draw on a canvas. */
  images: string[];
  model: string;
}

export function coverArtConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

function extractImageDataUrls(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const candidates = (payload as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates)) return [];
  const parts = (candidates[0] as { content?: { parts?: unknown } } | undefined)?.content?.parts;
  if (!Array.isArray(parts)) return [];
  const urls: string[] = [];
  for (const part of parts) {
    if (!part || typeof part !== "object") continue;
    const inline = (part as { inlineData?: unknown }).inlineData as { data?: unknown; mimeType?: unknown } | undefined;
    if (inline && typeof inline.data === "string" && inline.data) {
      const mime = typeof inline.mimeType === "string" && inline.mimeType.startsWith("image/") ? inline.mimeType : "image/png";
      urls.push(`data:${mime};base64,${inline.data}`);
    }
  }
  return urls;
}

async function callImageModel(model: string, prompt: string, apiKey: string, options: CoverArtOptions): Promise<string[]> {
  const fetchFn = options.fetchFn ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const response = await fetchFn(`${GEMINI_API_BASE}/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "2:3" } },
      }),
      signal: controller.signal,
    });
    if (!response.ok) return [];
    return extractImageDataUrls(await response.json());
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

// One generation request: walk the model chain until one answers, then
// ask it for up to COVER_CANDIDATE_LIMIT candidates in total. Any model
// that answers with an image ends the walk; a model that fails is not
// retried within the same request.
export async function generateCoverArt(prompt: string, options: CoverArtOptions = {}): Promise<CoverArtResult | null> {
  const apiKey = options.apiKey ?? process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  const wanted = Math.max(1, Math.min(COVER_CANDIDATE_LIMIT, options.candidates ?? COVER_CANDIDATE_LIMIT));
  for (const model of COVER_ART_MODELS) {
    const first = await callImageModel(model, prompt, apiKey, options);
    if (!first.length) continue;
    const images = [...first];
    while (images.length < wanted) {
      const more = await callImageModel(model, prompt, apiKey, options);
      if (!more.length) break;
      images.push(...more);
    }
    return { images: images.slice(0, wanted), model };
  }
  return null;
}
