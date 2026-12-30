// Server-only audiobook narration module. This file is imported only by
// API routes under app/api, never by client components. The Gemini API
// key is read from the server environment (GEMINI_API_KEY) and is never
// sent to the browser.
//
// Narration uses the current Gemini text to speech API shape, verified
// against Google's official speech generation docs on 2026-12-30:
//
// - Primary: the Interactions API, POST /v1beta/interactions with the
//   gemini-3.8-flash-tts models. The request asks for audio/l16 at
//   24,000 Hz, so each reply is headerless 16 bit little endian mono PCM.
//   The base64 audio arrives in steps[].content[] entries whose type is
//   "audio". Chapter text is chunked at sentence boundaries, narrated in
//   order, the PCM is joined, and the result is wrapped as one WAV file.
// - Fallback: the legacy generateContent speech shape with the older TTS
//   models, whose audio arrives as inlineData with an L16 mime type.
//
// There is no fake fallback. When no key is configured, or every model
// call fails, narrateChapterAudio returns null and the route answers
// honestly with source "unavailable" and a plain message.

export const AUDIOBOOK_SAMPLE_RATE = 24_000;
export const AUDIOBOOK_CHANNELS = 1;
export const AUDIOBOOK_BITS_PER_SAMPLE = 16;
export const AUDIOBOOK_CHUNK_MAX_CHARS = 3_500;

const INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
const GENERATE_CONTENT_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const DEFAULT_TIMEOUT_MS = 120_000;

export type AudiobookSource = "gemini-tts" | "unavailable";

// Voices and file naming live in lib/audiobook-voices.ts so client
// components can use them without importing this server-only module.
// They are re-exported here for API routes and tests.
export { AUDIOBOOK_VOICES, DEFAULT_AUDIOBOOK_VOICE_ID, audiobookFilename, getAudiobookVoice, type AudiobookVoice } from "./audiobook-voices";
import { getAudiobookVoice, type AudiobookVoice } from "./audiobook-voices";

// ---------------------------------------------------------------------------
// Model chain: current Interactions API models first, legacy shape last.
// ---------------------------------------------------------------------------

export interface AudiobookModel {
  model: string;
  api: "interactions" | "generateContent";
}

export const AUDIOBOOK_MODELS: AudiobookModel[] = [
  { model: "gemini-3.8-flash-tts", api: "interactions" },
  { model: "gemini-3.8-flash-lite-tts", api: "interactions" },
  { model: "gemini-3.1-flash-tts-preview", api: "generateContent" },
  { model: "gemini-2.5-pro-preview-tts", api: "generateContent" },
];

// ---------------------------------------------------------------------------
// Text chunking: split at sentence boundaries so no chunk is cut mid
// sentence. A single sentence longer than the limit is split at word
// boundaries, and only then mid word as a last resort.
// ---------------------------------------------------------------------------

export function splitSentences(text: string): string[] {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  const matches = normalized.match(/[^.!?]+[.!?]+(?:["'”’)\]]+)?|\S[^.!?]*$/g);
  return (matches ?? [normalized]).map((sentence) => sentence.trim()).filter(Boolean);
}

function splitLongSentence(sentence: string, maxChars: number): string[] {
  const pieces: string[] = [];
  let rest = sentence.trim();
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf(" ", maxChars);
    if (cut < Math.floor(maxChars / 2)) cut = maxChars;
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

export function chunkNarrationText(text: string, maxChars: number = AUDIOBOOK_CHUNK_MAX_CHARS): string[] {
  const limit = Math.max(200, Math.floor(maxChars) || AUDIOBOOK_CHUNK_MAX_CHARS);
  const chunks: string[] = [];
  let current = "";
  const push = () => {
    if (current.trim()) chunks.push(current.trim());
    current = "";
  };
  for (const sentence of splitSentences(text)) {
    if (sentence.length > limit) {
      push();
      chunks.push(...splitLongSentence(sentence, limit));
      continue;
    }
    if (current && current.length + 1 + sentence.length > limit) push();
    current = current ? `${current} ${sentence}` : sentence;
  }
  push();
  return chunks;
}

// ---------------------------------------------------------------------------
// WAV wrapping: canonical 44 byte header for 16 bit PCM.
// ---------------------------------------------------------------------------

export function pcmToWav(pcm: Buffer, sampleRate: number = AUDIOBOOK_SAMPLE_RATE, channels: number = AUDIOBOOK_CHANNELS, bitsPerSample: number = AUDIOBOOK_BITS_PER_SAMPLE): Buffer {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** The raw PCM inside a WAV buffer, so a WAV reply can be joined with PCM chunks. */
export function wavToPcm(wav: Buffer): Buffer {
  if (wav.length < 44 || wav.toString("ascii", 0, 4) !== "RIFF") return wav;
  let offset = 12;
  while (offset + 8 <= wav.length) {
    const chunkId = wav.toString("ascii", offset, offset + 4);
    const chunkSize = wav.readUInt32LE(offset + 4);
    if (chunkId === "data") return wav.subarray(offset + 8, offset + 8 + chunkSize);
    offset += 8 + chunkSize + (chunkSize % 2);
  }
  return wav.subarray(44);
}

export function estimateAudioSeconds(pcmBytes: number, sampleRate: number = AUDIOBOOK_SAMPLE_RATE): number {
  const bytesPerSecond = sampleRate * AUDIOBOOK_CHANNELS * (AUDIOBOOK_BITS_PER_SAMPLE / 8);
  return Math.round((pcmBytes / bytesPerSecond) * 10) / 10;
}

// ---------------------------------------------------------------------------
// Response extraction.
// ---------------------------------------------------------------------------

interface AudioPart {
  pcm: Buffer;
  mimeType: string;
}

function partFromBase64(data: unknown, mimeType: unknown): AudioPart | null {
  if (typeof data !== "string" || !data) return null;
  const raw = Buffer.from(data, "base64");
  if (!raw.length) return null;
  const mime = typeof mimeType === "string" ? mimeType.toLowerCase() : "";
  return { pcm: mime.includes("wav") ? wavToPcm(raw) : raw, mimeType: mime };
}

/** Interactions API: base64 audio lives in steps[].content[] entries of type "audio". */
export function extractInteractionsAudio(payload: unknown): AudioPart | null {
  if (!payload || typeof payload !== "object") return null;
  const steps = (payload as { steps?: unknown }).steps;
  if (!Array.isArray(steps)) return null;
  const parts: AudioPart[] = [];
  for (const step of steps) {
    const content = (step as { content?: unknown } | null)?.content;
    if (!Array.isArray(content)) continue;
    for (const item of content) {
      if (!item || typeof item !== "object") continue;
      const entry = item as { type?: unknown; data?: unknown; mime_type?: unknown; mimeType?: unknown };
      if (entry.type !== "audio") continue;
      const part = partFromBase64(entry.data, entry.mime_type ?? entry.mimeType);
      if (part) parts.push(part);
    }
  }
  if (!parts.length) return null;
  return { pcm: Buffer.concat(parts.map((part) => part.pcm)), mimeType: parts[0].mimeType };
}

/** Legacy generateContent speech shape: candidates[0].content.parts[].inlineData. */
export function extractGenerateContentAudio(payload: unknown): AudioPart | null {
  if (!payload || typeof payload !== "object") return null;
  const candidates = (payload as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates)) return null;
  const parts = (candidates[0] as { content?: { parts?: unknown } } | undefined)?.content?.parts;
  if (!Array.isArray(parts)) return null;
  const found: AudioPart[] = [];
  for (const part of parts) {
    const inline = (part as { inlineData?: { data?: unknown; mimeType?: unknown } } | null)?.inlineData;
    if (!inline) continue;
    const audio = partFromBase64(inline.data, inline.mimeType);
    if (audio) found.push(audio);
  }
  if (!found.length) return null;
  return { pcm: Buffer.concat(found.map((part) => part.pcm)), mimeType: found[0].mimeType };
}

// ---------------------------------------------------------------------------
// Narration calls.
// ---------------------------------------------------------------------------

export interface NarrateOptions {
  voiceId?: string;
  fetchFn?: typeof fetch;
  apiKey?: string;
  timeoutMs?: number;
  maxCharsPerChunk?: number;
}

export interface NarrationResult {
  wav: Buffer;
  pcmBytes: number;
  seconds: number;
  model: string;
  voice: AudiobookVoice;
  chunks: number;
  source: AudiobookSource;
}

export function audiobookConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

async function callInteractions(model: string, text: string, voiceName: string, apiKey: string, options: NarrateOptions): Promise<AudioPart | null> {
  const fetchFn = options.fetchFn ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const response = await fetchFn(INTERACTIONS_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        model,
        input: [{ type: "user_input", content: [{ type: "text", text }] }],
        response_format: { type: "audio", mime_type: "audio/l16", sample_rate: AUDIOBOOK_SAMPLE_RATE },
        generation_config: { speech_config: [{ voice: voiceName }] },
      }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return extractInteractionsAudio(await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function callGenerateContent(model: string, text: string, voiceName: string, apiKey: string, options: NarrateOptions): Promise<AudioPart | null> {
  const fetchFn = options.fetchFn ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const response = await fetchFn(`${GENERATE_CONTENT_BASE}/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
        },
      }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return extractGenerateContentAudio(await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function narrateWithModel(definition: AudiobookModel, chunks: string[], voiceName: string, apiKey: string, options: NarrateOptions): Promise<Buffer | null> {
  const pcmParts: Buffer[] = [];
  for (const chunk of chunks) {
    const part = definition.api === "interactions"
      ? await callInteractions(definition.model, chunk, voiceName, apiKey, options)
      : await callGenerateContent(definition.model, chunk, voiceName, apiKey, options);
    if (!part || !part.pcm.length) return null;
    pcmParts.push(part.pcm);
  }
  return Buffer.concat(pcmParts);
}

/**
 * Narrate one chapter of text. Returns null when narration is unavailable
 * (no key, or every model in the chain failed), so the route can answer
 * honestly instead of inventing audio.
 */
export async function narrateChapterAudio(text: string, options: NarrateOptions = {}): Promise<NarrationResult | null> {
  const apiKey = options.apiKey ?? process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  const chunks = chunkNarrationText(text, options.maxCharsPerChunk);
  if (!chunks.length) return null;
  const voice = getAudiobookVoice(options.voiceId);
  for (const definition of AUDIOBOOK_MODELS) {
    const pcm = await narrateWithModel(definition, chunks, voice.voiceName, apiKey, options);
    if (pcm && pcm.length) {
      return {
        wav: pcmToWav(pcm),
        pcmBytes: pcm.length,
        seconds: estimateAudioSeconds(pcm.length),
        model: definition.model,
        voice,
        chunks: chunks.length,
        source: "gemini-tts",
      };
    }
  }
  return null;
}
