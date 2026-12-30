// Server-only cover art generation. Imported only by app/api/cover-art,
// never by client components.
//
// First choice is the free route: Cloudflare Workers AI running the
// FLUX.1 schnell image model, which every Cloudflare account, free plan
// included, can call against a daily free pool of Neurons that resets at
// 00:00 UTC. It reads CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN
// from the server environment. When Cloudflare is not configured, or
// its free pool is used up for the day, the Gemini image models are
// tried next on GEMINI_API_KEY, the same key the writing brain uses
// (note: Gemini image generation has no free tier, so that path only
// answers on a paid Gemini plan). Returns null on any total failure
// (nothing configured, quota, network, error status, no image in the
// reply) so the route can answer honestly that cover art is not
// available yet instead of inventing artwork.

import { COVER_ART_MODELS, COVER_CANDIDATE_LIMIT } from "./cover-prompt";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const CLOUDFLARE_API_BASE = "https://api.cloudflare.com/client/v4/accounts";
export const CLOUDFLARE_COVER_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const DEFAULT_TIMEOUT_MS = 90_000;

export interface CoverArtOptions {
  fetchFn?: typeof fetch;
  apiKey?: string;
  cloudflareAccountId?: string;
  cloudflareApiToken?: string;
  timeoutMs?: number;
  candidates?: number;
}

export interface CoverArtResult {
  /** Candidate covers as data URLs, ready to store or draw on a canvas. */
  images: string[];
  model: string;
}

export function coverArtConfigured(): boolean {
  return Boolean(
    (process.env.CLOUDFLARE_ACCOUNT_ID?.trim() && process.env.CLOUDFLARE_API_TOKEN?.trim()) ||
    process.env.GEMINI_API_KEY?.trim(),
  );
}

function cloudflareCredentials(options: CoverArtOptions): { accountId: string; apiToken: string } | null {
  const accountId = (options.cloudflareAccountId ?? process.env.CLOUDFLARE_ACCOUNT_ID)?.trim();
  const apiToken = (options.cloudflareApiToken ?? process.env.CLOUDFLARE_API_TOKEN)?.trim();
  return accountId && apiToken ? { accountId, apiToken } : null;
}

// One FLUX.1 schnell call returns one square JPEG as base64 in
// result.image. The request body takes only a prompt and a step count:
// sending width or height is an error on this model, and a seed field
// is rejected outright (HTTP 400, error 5006, "Additional or
// unevaluated properties '/seed'"), so no seed is sent. The square art
// is fine because the studio typesets by centre cropping to the cover
// shape, the same way it treats uploaded square artwork. Candidate
// variety comes from the prompt, which already varies by scene and
// style; the calls in one request send the same prompt.
async function callCloudflare(prompt: string, credentials: { accountId: string; apiToken: string }, options: CoverArtOptions): Promise<string[]> {
  const fetchFn = options.fetchFn ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const response = await fetchFn(`${CLOUDFLARE_API_BASE}/${credentials.accountId}/ai/run/${CLOUDFLARE_COVER_MODEL}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${credentials.apiToken}` },
      body: JSON.stringify({ prompt, steps: 4 }),
      signal: controller.signal,
    });
    if (!response.ok) {
      let detail = "";
      try {
        detail = typeof response.text === "function" ? (await response.text()).slice(0, 500) : "";
      } catch { /* body unreadable: the status alone is still worth logging */ }
      console.error(`cover-art: cloudflare ${CLOUDFLARE_COVER_MODEL} answered HTTP ${response.status}${detail ? `: ${detail}` : ""}`);
      return [];
    }
    const payload = (await response.json()) as { success?: unknown; result?: { image?: unknown }; errors?: unknown } | null;
    const image = payload?.result?.image;
    if (payload?.success === true && typeof image === "string" && image) {
      return [`data:image/jpeg;base64,${image}`];
    }
    console.error(`cover-art: cloudflare ${CLOUDFLARE_COVER_MODEL} answered without an image: ${JSON.stringify(payload?.errors ?? []).slice(0, 300)}`);
    return [];
  } catch (error) {
    console.error(`cover-art: cloudflare ${CLOUDFLARE_COVER_MODEL} request failed: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  } finally {
    clearTimeout(timeout);
  }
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
    if (!response.ok) {
      // Log the real reason (status plus a short body snippet, never the
      // API key) so a failure in production can be diagnosed from the
      // server logs instead of vanishing into the honest fallback message.
      let detail = "";
      try {
        detail = typeof response.text === "function" ? (await response.text()).slice(0, 500) : "";
      } catch { /* body unreadable: the status alone is still worth logging */ }
      console.error(`cover-art: ${model} answered HTTP ${response.status}${detail ? `: ${detail}` : ""}`);
      return [];
    }
    return extractImageDataUrls(await response.json());
  } catch (error) {
    console.error(`cover-art: ${model} request failed: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

// One generation request. The free Cloudflare route goes first when it
// is configured: one call per candidate, up to
// COVER_CANDIDATE_LIMIT candidates in total. If Cloudflare is not
// configured or answers nothing (free pool used up, outage), the Gemini
// model chain is walked until one model answers, then that model is
// asked for the remaining candidates. A provider that fails is not
// retried within the same request beyond this plan.
export async function generateCoverArt(prompt: string, options: CoverArtOptions = {}): Promise<CoverArtResult | null> {
  const wanted = Math.max(1, Math.min(COVER_CANDIDATE_LIMIT, options.candidates ?? COVER_CANDIDATE_LIMIT));
  const cloudflare = cloudflareCredentials(options);
  if (cloudflare) {
    const images: string[] = [];
    while (images.length < wanted) {
      const more = await callCloudflare(prompt, cloudflare, options);
      if (!more.length) break;
      images.push(...more);
    }
    if (images.length) return { images: images.slice(0, wanted), model: CLOUDFLARE_COVER_MODEL };
  }
  const apiKey = options.apiKey ?? process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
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
