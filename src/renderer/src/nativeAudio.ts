import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { Track } from "../../main/audio";
import type { UpdateProgress } from "../../release";

export type PlayerClock = Pick<
  HTMLAudioElement,
  | "currentTime"
  | "duration"
  | "ended"
  | "paused"
  | "readyState"
  | "addEventListener"
  | "removeEventListener"
>;
export type Player = PlayerClock &
  Pick<
    HTMLAudioElement,
    "src" | "play" | "pause" | "volume" | "seeking" | "playbackRate"
  > & { error: unknown };
type Status = {
  id: string;
  position: number;
  duration: number;
  playing: boolean;
  ready: boolean;
  error?: boolean;
};
type Action =
  "pause" | "resume" | "seek" | "volume" | "lock" | "stop" | "unlock";
export type CatalogFilter = "music_songs" | "music_videos" | "videos";
export type CatalogItem = {
  id: string;
  title: string;
  channel: string;
  duration: number;
  category: "song" | "video";
  artwork?: string;
  description?: string;
  verified?: boolean;
};
export type ExtractedAudio = {
  videoId: string;
  url: string;
  sources: string[];
  offline?: boolean;
  mimeType: string;
  bitrate: number;
  userAgent: string;
  headers: Record<string, string>;
};
export type OfflineDownloadItem = {
  id: string;
  youtubeId: string;
  title: string;
  artist: string;
  duration: number;
  thumbnail?: string;
  coverPath?: string;
  coverUri?: string;
  filePath: string;
  uri: string;
  sizeBytes: number;
};
export type DownloadProgress = {
  id: string;
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
};
export type NativeTransitionDetail = {
  id: string;
  index: number;
  repeat: "off" | "repeat_playlist" | "repeat_once" | "repeat_infinite";
  loading?: boolean;
  appendedTrack?: Track & { artwork?: string };
};
const plugin = registerPlugin<{
  searchCatalog(options: {
    query: string;
    filter?: CatalogFilter;
  }): Promise<{ entries: CatalogItem[] }>;
  radioCatalog(options: {
    videoId: string;
    title: string;
    artist: string;
  }): Promise<{ entries: CatalogItem[] }>;
  syncQueue(options: {
    queue: {
      id: string;
      title: string;
      artist: string;
      artwork?: string;
      duration?: number | null;
    }[];
    index: number;
    repeat: string;
    autoplay: boolean;
  }): Promise<void>;
  importYouTubePlaylist(options: {
    url: string;
  }): Promise<{ name: string; entries: CatalogItem[] }>;
  extractAudio(options: {
    videoId: string;
    refresh?: boolean;
  }): Promise<ExtractedAudio>;
  setEqualizer(options: {
    enabled: boolean;
    gains: number[];
  }): Promise<{ enabled: boolean; active: boolean; gains: number[] }>;
  getAppVersion(): Promise<{ version: string }>;
  downloadAndInstallUpdate(options: {
    url: string;
  }): Promise<{ status: "installing" | "permission_required" }>;
  installPendingUpdate(): Promise<{
    status: "installing" | "permission_required" | "none";
  }>;
  cancelUpdateDownload(): Promise<void>;
  recordMicrophone(options?: {
    durationMs?: number;
  }): Promise<{ pcmBase64: string; sampleRate: number; byteLength: number }>;
  cancelMicrophone(): Promise<void>;
  downloadTrack(options: {
    id: string;
    youtubeId: string;
    title?: string;
    artist?: string;
    duration?: number | null;
    thumbnail?: string;
  }): Promise<OfflineDownloadItem>;
  deleteDownload(options: {
    id: string;
  }): Promise<{ id: string; deleted: boolean }>;
  listDownloads(): Promise<{ entries: OfflineDownloadItem[] }>;
  getDownloadedPath(options: {
    id: string;
  }): Promise<(OfflineDownloadItem & { exists: true }) | { exists: false }>;
  play(options: {
    id: string;
    title: string;
    artist: string;
    artwork?: string;
    source: string;
    sources?: string[];
    duration?: number | null;
    volume: number;
  }): Promise<void>;
  chooseFile(): Promise<{ source: string }>;
  control(options: { action: Action; value?: number }): Promise<void>;
  addListener(
    name: "onDownloadProgress",
    callback: (progress: DownloadProgress) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    name: "onUpdateProgress",
    callback: (progress: UpdateProgress) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    name: "onNativeTransition",
    callback: (transition: NativeTransitionDetail) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    name: string,
    callback: (state: Status) => void,
  ): Promise<PluginListenerHandle>;
}>("HiroPlayback");

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export class NativeAudio extends EventTarget {
  src = "";
  duration = 0;
  paused = true;
  ended = false;
  readyState = 0;
  playbackRate = 1;
  seeking = false;
  error = false;
  private position = 0;
  private positionAt = 0;
  private gain = 1;
  private track?: Track;
  private candidates: string[] = [];
  private syncedTracks = new Map<string, Track & { artwork?: string }>();
  private progressListeners = new Set<(p: DownloadProgress) => void>();
  private updateListeners = new Set<(p: UpdateProgress) => void>();

  constructor() {
    super();
    for (const name of [
      "onStateChange",
      "onProgress",
      "onTrackEnded",
      "onNext",
      "onPrevious",
    ]) {
      void plugin
        .addListener(name, (state) => {
          if (name === "onNext" || name === "onPrevious") {
            if (this.track) this.dispatchEvent(new Event(name));
            return;
          }
          if (!this.track || this.track.id !== state.id || !this.src) return;
          this.position = state.position;
          this.positionAt = performance.now();
          this.duration = state.duration;
          this.readyState = state.ready ? 4 : 0;
          this.paused = !state.playing;
          this.ended = name === "onTrackEnded";
          this.error = !!state.error;
          const event = this.error
            ? "error"
            : this.ended
              ? "ended"
              : name === "onProgress"
                ? "timeupdate"
                : state.playing
                  ? "playing"
                  : "pause";
          this.dispatchEvent(new Event(event));
        })
        .catch(() => {
          this.error = true;
        });
    }
    void plugin
      .addListener("onNativeTransition", (detail) => {
        if (detail.appendedTrack) {
          this.syncedTracks.set(detail.appendedTrack.id, detail.appendedTrack);
        }
        const nextTrack =
          detail.appendedTrack ?? this.syncedTracks.get(detail.id);
        if (nextTrack) {
          this.track = nextTrack;
          this.duration = nextTrack.duration ?? 0;
        }
        this.src = "native://" + detail.id;
        this.candidates = [];
        this.position = 0;
        this.positionAt = performance.now();
        this.ended = false;
        this.error = false;
        this.readyState = detail.loading ? 0 : 4;
        this.dispatchEvent(
          new CustomEvent<NativeTransitionDetail>("nativetransition", {
            detail,
          }),
        );
      })
      .catch(() => {});
    void plugin
      .addListener("onDownloadProgress", (progress) => {
        for (const cb of this.progressListeners) cb(progress);
      })
      .catch(() => {});
    void plugin
      .addListener("onUpdateProgress", (progress) => {
        for (const cb of this.updateListeners) cb(progress);
      })
      .catch(() => {});
  }

  get currentTime() {
    if (
      !this.paused &&
      !this.ended &&
      this.readyState === 4 &&
      this.positionAt > 0
    ) {
      const delta = Math.min(
        0.55,
        Math.max(0, (performance.now() - this.positionAt) / 1000),
      );
      const estimated = this.position + delta * this.playbackRate;
      return this.duration > 0 ? Math.min(this.duration, estimated) : estimated;
    }
    return this.position;
  }
  set currentTime(value: number) {
    this.position = value;
    this.positionAt = performance.now();
    this.control("seek", value);
    this.dispatchEvent(new Event("seeked"));
  }
  get volume() {
    return this.gain;
  }
  set volume(value: number) {
    this.gain = value;
    this.control("volume", value);
  }
  private control(action: Action, value?: number) {
    void plugin
      .control({ action, value })
      .catch(() => this.dispatchEvent(new Event("error")));
  }
  async unlock() {
    await plugin.control({ action: "unlock" });
  }
  async setEqualizer(enabled: boolean, gains: number[]) {
    return plugin.setEqualizer({ enabled, gains });
  }
  async recordMicrophone(
    signal: AbortSignal,
    durationMs = 7000,
  ): Promise<Uint8Array> {
    signal.throwIfAborted();
    const onAbort = () => {
      void plugin.cancelMicrophone().catch(() => {});
    };
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      const result = await plugin.recordMicrophone({ durationMs });
      signal.throwIfAborted();
      return base64ToBytes(result.pcmBase64);
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  }
  onDownloadProgress(callback: (progress: DownloadProgress) => void) {
    this.progressListeners.add(callback);
    return () => {
      this.progressListeners.delete(callback);
    };
  }
  onUpdateProgress(callback: (progress: UpdateProgress) => void) {
    this.updateListeners.add(callback);
    return () => {
      this.updateListeners.delete(callback);
    };
  }
  async getAppVersion(): Promise<string> {
    return (await plugin.getAppVersion()).version;
  }
  async downloadAndInstallUpdate(url: string) {
    return plugin.downloadAndInstallUpdate({ url });
  }
  async installPendingUpdate() {
    return plugin.installPendingUpdate();
  }
  cancelUpdateDownload() {
    void plugin.cancelUpdateDownload().catch(() => {});
  }
  async downloadTrack(track: Track & { artwork?: string }) {
    return plugin.downloadTrack({
      id: track.id,
      youtubeId: track.id,
      title: track.title,
      artist: track.channel,
      duration: track.duration,
      thumbnail:
        "artwork" in track && typeof track.artwork === "string"
          ? track.artwork
          : undefined,
    });
  }
  async deleteDownload(id: string) {
    return (await plugin.deleteDownload({ id })).deleted;
  }
  async listDownloads() {
    return (await plugin.listDownloads()).entries ?? [];
  }
  async getDownloadedPath(id: string) {
    return plugin.getDownloadedPath({ id });
  }
  async importYouTubePlaylist(url: string) {
    return plugin.importYouTubePlaylist({ url });
  }
  async searchCatalog(
    query: string,
    filter: CatalogFilter = "music_songs",
  ): Promise<CatalogItem[]> {
    return (await plugin.searchCatalog({ query, filter })).entries ?? [];
  }
  async radioCatalog(track: Track): Promise<CatalogItem[]> {
    return (
      (
        await plugin.radioCatalog({
          videoId: track.id,
          title: track.title,
          artist: track.channel,
        })
      ).entries ?? []
    );
  }
  syncQueue(
    queue: (Track & { artwork?: string })[],
    index: number,
    repeat: string,
    autoplay: boolean,
  ) {
    this.syncedTracks.clear();
    const serialized = queue.map((item) => {
      this.syncedTracks.set(item.id, item);
      return {
        id: item.id,
        title: item.title,
        artist: item.channel,
        artwork:
          "artwork" in item && typeof item.artwork === "string"
            ? item.artwork
            : undefined,
        duration: item.duration,
      };
    });
    void plugin
      .syncQueue({
        queue: serialized,
        index,
        repeat,
        autoplay,
      })
      .catch(() => {});
  }
  async extractAudio(videoId: string, refresh = false) {
    return plugin.extractAudio({ videoId, refresh });
  }
  async chooseFile() {
    return (await plugin.chooseFile()).source;
  }
  setTrack(track: Track) {
    this.track = track;
  }
  setSources(sources: string[]) {
    this.candidates = sources;
  }
  prepareSwitch(track: Track) {
    this.src = "";
    this.candidates = [];
    this.track = track;
    this.position = 0;
    this.positionAt = 0;
    this.duration = track.duration ?? 0;
    this.paused = true;
    this.readyState = 0;
    this.ended = false;
    this.error = false;
  }
  async play() {
    if (!this.track || !this.src) throw Error();
    if (this.readyState || this.ended) {
      this.ended = false;
      await plugin.control({ action: "resume" });
      return;
    }
    const track = this.track;
    await plugin.play({
      id: track.id,
      title: track.title,
      artist: track.channel,
      artwork:
        "artwork" in track && typeof track.artwork === "string"
          ? track.artwork
          : undefined,
      source: this.src,
      sources: this.candidates.length ? this.candidates : [this.src],
      duration: track.duration,
      volume: this.gain,
    });
  }
  pause() {
    this.control("pause");
  }
  stop(lock = false) {
    this.src = "";
    this.candidates = [];
    this.track = undefined;
    this.position = 0;
    this.positionAt = 0;
    this.duration = 0;
    this.paused = true;
    this.readyState = 0;
    this.ended = false;
    this.error = false;
    if (lock) this.syncedTracks.clear();
    this.control(lock ? "lock" : "stop");
  }
}
