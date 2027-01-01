import { CapacitorHttp } from "@capacitor/core";
import { SignatureGenerator } from "shazam-api/dist/algorithm";
import { getRandomUserAgent } from "shazam-api/dist/agents";
import type { Recognition } from "../../main/recognition";

const NO_MATCH: Recognition = {
  error:
    "No se pudo identificar la canción. Acerca el micrófono o sube el volumen e inténtalo de nuevo.",
};

function randomUuidUpper(): string {
  return crypto.randomUUID().toUpperCase();
}

function bytesToBase64(bytes: number[] | Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.slice(i, i + chunk);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function pcm16LeToSamples(pcm: Uint8Array): number[] {
  const count = Math.floor(pcm.byteLength / 2);
  const samples = new Array<number>(count);
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  for (let i = 0; i < count; i++) {
    samples[i] = view.getInt16(i * 2, true);
  }
  return samples;
}

function looksLikeEncodedContainer(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) return false;
  // WebM/EBML (0x1A 0x45 0xDF 0xA3) or Ogg ("OggS") or MP4 ("ftyp")
  if (
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    return true;
  }
  if (
    bytes[0] === 0x4f &&
    bytes[1] === 0x67 &&
    bytes[2] === 0x67 &&
    bytes[3] === 0x53
  ) {
    return true;
  }
  if (
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    return true;
  }
  return false;
}

async function decodeContainerToSamples16k(
  bytes: Uint8Array,
): Promise<number[]> {
  const ctx = new AudioContext();
  try {
    const copy = bytes.slice().buffer;
    const decoded = await ctx.decodeAudioData(copy);
    const targetFrames = Math.max(1, Math.ceil(decoded.duration * 16000));
    const offline = new OfflineAudioContext(1, targetFrames, 16000);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    const channel = rendered.getChannelData(0);
    const samples = new Array<number>(channel.length);
    for (let i = 0; i < channel.length; i++) {
      const clamped = Math.max(-1, Math.min(1, channel[i]));
      samples[i] = Math.round(clamped * 32767);
    }
    return samples;
  } finally {
    void ctx.close().catch(() => {});
  }
}

export async function identifyAndroid(bytes: Uint8Array): Promise<Recognition> {
  const samples = looksLikeEncodedContainer(bytes)
    ? await decodeContainerToSamples16k(bytes)
    : pcm16LeToSamples(bytes);

  if (samples.length < 80000) return NO_MATCH;

  const generator = new SignatureGenerator();
  const signature = generator.getSignature(samples);
  if (!signature) return NO_MATCH;

  const rawBinary = signature.encodeToBinary();
  const uri = "data:audio/vnd.shazam.sig;base64," + bytesToBase64(rawBinary);
  const sampleMs = Math.round(
    (signature.numberSamples / signature.sampleRateHz) * 1000,
  );

  const url =
    `https://amp.shazam.com/discovery/v5/en/US/android/-/tag/${randomUuidUpper()}/${randomUuidUpper()}` +
    "?sync=true&webv3=true&sampling=true&connected=&shazamapiversion=v3&sharehub=true&video=v3";

  const response = await CapacitorHttp.post({
    url,
    connectTimeout: 8000,
    readTimeout: 12000,
    headers: {
      "X-Shazam-Platform": "IPHONE",
      "X-Shazam-AppVersion": "14.1.0",
      Accept: "*/*",
      "Content-Type": "application/json",
      "Accept-Language": "en",
      "User-Agent": getRandomUserAgent(),
    },
    data: {
      timezone:
        Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Santiago",
      signature: {
        uri,
        samplems: sampleMs,
      },
      timestamp: Date.now(),
      context: {},
      geolocation: {},
    },
  });

  if (response.status !== 200) {
    throw new Error("Servicio de reconocimiento no disponible");
  }

  const payload =
    typeof response.data === "string"
      ? (JSON.parse(response.data) as Record<string, unknown>)
      : (response.data as Record<string, unknown>);

  const matches = Array.isArray(payload?.matches) ? payload.matches : [];
  if (!matches.length) return NO_MATCH;

  const song = payload?.track as Record<string, unknown> | undefined;
  const title = typeof song?.title === "string" ? song.title.trim() : "";
  const artist = typeof song?.subtitle === "string" ? song.subtitle.trim() : "";
  if (!title || !artist) return NO_MATCH;

  const images = song?.images as Record<string, unknown> | undefined;
  const coverRaw = typeof images?.coverart === "string" ? images.coverart : "";
  let cover: string | undefined;
  try {
    const parsed = new URL(coverRaw);
    if (
      parsed.protocol === "https:" &&
      /^is[1-5]-ssl\.mzstatic\.com$/.test(parsed.hostname)
    ) {
      cover = parsed.href;
    }
  } catch {
    cover = undefined;
  }

  return { title, artist, cover };
}
