import { Ytdl, YtdlError } from "@distube/ytdl-core";
import { Innertube } from "youtubei.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { MemoryCache } from "./cache.ts";

const player = new Ytdl({ timeoutMs: 1800 });
export async function directSources(id: string, signal: AbortSignal) {
  const info = await player.getInfo(id, { signal }).catch((error: unknown) => {
    if (
      YtdlError.is(error) &&
      !["NO_FORMAT", "PLAYER_SOLVE_FAILED", "REQUEST_FAILED"].includes(
        error.code,
      )
    )
      throw error;
    return null;
  });
  signal.throwIfAborted();
  if (!info) return [];
  const formats = info.formats.filter(
    (f) =>
      f.hasAudio &&
      !f.hasVideo &&
      !f.isDrm &&
      !f.isDrc &&
      !f.drmFamilies?.length &&
      !f.isHLS &&
      !f.isOtf &&
      !f.isLive &&
      f.url &&
      ((f.container === "webm" && f.audioCodec === "opus") ||
        (f.container === "mp4" && f.audioCodec?.startsWith("mp4a"))),
  );
  const seen = new Set<string>();
  return formats
    .sort((a, b) => (b.audioBitrate ?? 0) - (a.audioBitrate ?? 0))
    .flatMap((f) => {
      const url = URL.parse(f.url!);
      if (
        url?.protocol !== "https:" ||
        !url.hostname.endsWith(".googlevideo.com") ||
        seen.has(f.container)
      )
        return [];
      seen.add(f.container);
      return [url.href];
    })
    .slice(0, 2);
}

const signals = new AsyncLocalStorage<AbortSignal>();
let client: Promise<Innertube> | undefined;
export function connectPlayer() {
  client ??= Innertube.create({
    fetch: (input, init) => {
      const signal = signals.getStore();
      return fetch(input, {
        ...init,
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(1800)])
          : AbortSignal.timeout(5000),
      });
    },
  }).catch((error) => {
    client = undefined;
    throw error;
  });
  return client;
}

export async function nativeSources(id: string, signal: AbortSignal) {
  const yt = await connectPlayer();
  signal.throwIfAborted();
  const info = await signals.run(signal, () => yt.getBasicInfo(id));
  if (info.playability_status?.status !== "OK") return [];
  const formats = info.streaming_data?.adaptive_formats ?? [];
  return formats
    .filter(
      (f) =>
        f.has_audio &&
        !f.has_video &&
        !f.drm_families?.length &&
        !f.drm_track_type &&
        f.url &&
        /^audio\/(webm; codecs="opus"|mp4; codecs="mp4a\.)/.test(f.mime_type),
    )
    .sort((a, b) => Math.abs(a.bitrate - 140000) - Math.abs(b.bitrate - 140000))
    .flatMap((f) => {
      const url = URL.parse(f.url!);
      return url?.protocol === "https:" &&
        url.hostname.endsWith(".googlevideo.com")
        ? [url.href]
        : [];
    })
    .slice(0, 2);
}

type Job = {
  controller: AbortController;
  result: Promise<string[]>;
  users: number;
};
export class StreamResolver {
  private readonly cache = new MemoryCache<string[]>(96);
  private readonly pending = new Map<string, Job>();
  private readonly warming = new Map<string, AbortController>();
  private queued?: string;
  private readonly load: (
    id: string,
    signal: AbortSignal,
    refresh: boolean,
  ) => Promise<string[]>;
  constructor(load: StreamResolver["load"]) {
    this.load = load;
  }
  async resolve(id: string, signal: AbortSignal, refresh = false) {
    signal.throwIfAborted();
    if (refresh) this.cache.delete(id);
    const cached = this.cache.get(id);
    if (cached) return cached;
    let job = this.pending.get(id);
    if (!job || job.controller.signal.aborted) {
      const controller = new AbortController();
      const result = this.load(id, controller.signal, refresh)
        .then((sources) => {
          controller.signal.throwIfAborted();
          if (sources.length) {
            const expires = Math.min(
              ...sources.map((source) => {
                const seconds = Number(
                  new URL(source).searchParams.get("expire"),
                );
                return seconds > 0 ? seconds * 1000 - 60000 : Infinity;
              }),
            );
            this.cache.set(id, sources, expires);
          }
          return sources;
        })
        .finally(() => {
          if (this.pending.get(id)?.controller === controller)
            this.pending.delete(id);
        });
      job = { controller, result, users: 0 };
      this.pending.set(id, job);
    }
    const task = job;
    task.users++;
    const release = () => {
      if (--task.users === 0) task.controller.abort();
    };
    signal.addEventListener("abort", release, { once: true });
    try {
      const sources = await task.result;
      signal.throwIfAborted();
      return sources;
    } finally {
      signal.removeEventListener("abort", release);
      if (!signal.aborted) release();
    }
  }
  warm(id: string) {
    if (this.cache.get(id) || this.pending.has(id)) return;
    if (this.warming.size >= 2) {
      this.queued = id;
      return;
    }
    const controller = new AbortController();
    this.warming.set(id, controller);
    void this.resolve(id, controller.signal)
      .catch(() => {})
      .finally(() => {
        this.warming.delete(id);
        if (this.queued) {
          const next = this.queued;
          this.queued = undefined;
          this.warm(next);
        }
      });
  }
  cancelWarm() {
    this.queued = undefined;
    this.warming.forEach((controller) => controller.abort());
  }
}
