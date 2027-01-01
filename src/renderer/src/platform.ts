import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Clipboard } from "@capacitor/clipboard";

import { supabase } from "./supabase";
import { get, lyrics, search } from "./androidMedia";
import { identifyAndroid } from "./shazamAndroid";
import { parseEmbed, playlistId } from "../../main/spotify";
import { bestVersions, normalize, type SearchMode } from "../../main/studio";
import type { Runtime } from "../../preload";
import type { Playlist } from "../../main/store";
import type { AudioResult, Playback, Track } from "../../main/audio";
import {
  isAllowedSupabaseReleaseUrl,
  type InstallUpdateResult,
} from "../../release";

import { NativeAudio } from "./nativeAudio";

declare const __APP_VERSION__: string;

export type DownloadedTrack = Track & {
  artwork?: string;
  sizeBytes?: number;
};

export function androidRuntime(): Runtime & {
  native: NativeAudio;
  downloadTrack: (track: Track & { artwork?: string }) => Promise<AudioResult>;
  deleteDownload: (id: string) => Promise<boolean>;
} {
  const native = new NativeAudio();
  let user = "";
  let revision = 0;
  let pending = "";
  let links: ((url: string) => void) | undefined;
  let update: (() => void) | undefined;
  const cache = new Map<
    string,
    { expires: number; value: Promise<Playback> }
  >();
  const knownMeta = new Map<string, Track & { artwork?: string }>();
  const jobs = new Set<number>();

  const key = () => "hiromusic:android:" + user;
  const prefsKey = () => "hiromusic:android:prefs:" + user;

  function rememberMeta(items: (Track & { artwork?: string })[]) {
    for (const item of items) {
      if (item?.id) knownMeta.set(item.id, item);
    }
    if (knownMeta.size > 300) {
      const oldest = knownMeta.keys().next().value;
      if (oldest) knownMeta.delete(oldest);
    }
  }

  function lists(): Playlist[] {
    try {
      return JSON.parse(localStorage.getItem(key()) ?? "[]");
    } catch {
      return [];
    }
  }
  function persist(items: Playlist[]) {
    localStorage.setItem(key(), JSON.stringify(items));
    update?.();
  }
  function readPreferences(): Record<string, string> {
    try {
      return JSON.parse(localStorage.getItem(prefsKey()) ?? "{}");
    } catch {
      return {};
    }
  }
  function receive(url: string) {
    if (
      !new RegExp("^hiromusic://playlist/[a-z0-9_-]{4,128}/?$", "i").test(url)
    )
      return;
    pending = url;
    links?.(url);
  }
  void App.addListener("appUrlOpen", (event) => receive(event.url));
  void App.getLaunchUrl().then((event) => {
    if (event) receive(event.url);
  });

  async function resolvePlayback(
    id: string,
    owner: string,
    refresh: boolean,
  ): Promise<Playback> {
    if (!user || user !== owner) return { error: "Acceso bloqueado." };
    // Prioridad 1: archivo offline privado en File(context.filesDir, "downloads")
    const offline = await native
      .getDownloadedPath(id)
      .catch(() => ({ exists: false as const }));
    if (user !== owner) return { error: "Acceso bloqueado." };
    if (offline.exists && offline.uri) {
      return { sources: [offline.uri] };
    }

    // Prioridad 2: streaming de solo audio vía NewPipeExtractor
    const extracted = await native.extractAudio(id, refresh);
    if (user !== owner) return { error: "Acceso bloqueado." };
    const sources = extracted.sources?.length
      ? extracted.sources
      : extracted.url
        ? [extracted.url]
        : [];
    if (!sources.length) {
      return { error: "Esta pista no tiene audio directo disponible." };
    }
    return { sources };
  }

  function play(id: string, refresh = false): Promise<Playback> {
    if (!user) return Promise.resolve({ error: "Acceso bloqueado." });
    const owner = user;
    const old = cache.get(id);
    if (!refresh && old && Date.now() < old.expires) return old.value;
    const value = resolvePlayback(id, owner, refresh)
      .then((result) => {
        if ("error" in result) cache.delete(id);
        return result;
      })
      .catch(() => {
        if (cache.get(id)?.value === value) cache.delete(id);
        return {
          error: "No se pudo extraer el audio de YouTube. Revisa tu conexión.",
        };
      });
    cache.set(id, { expires: Date.now() + 15 * 60 * 1000, value });
    if (cache.size > 40) cache.delete(cache.keys().next().value!);
    return value;
  }

  const results = new Map<
    string,
    { expires: number; value: ReturnType<typeof search> }
  >();
  const catalogLookup = (
    q: string,
    filter: "music_songs" | "music_videos" | "videos",
  ) => native.searchCatalog(q, filter);

  function find(q: string, mode: SearchMode = "songs") {
    const cacheKey = mode + ":" + q.trim().toLowerCase();
    const old = results.get(cacheKey);
    if (old && old.expires > Date.now()) return old.value;
    const value = search(q, mode, undefined, catalogLookup)
      .then((items) => {
        rememberMeta(items);
        return items;
      })
      .catch((error) => {
        if (results.get(cacheKey)?.value === value) results.delete(cacheKey);
        throw error;
      });
    results.set(cacheKey, { expires: Date.now() + 300000, value });
    if (results.size > 40) results.delete(results.keys().next().value!);
    return value;
  }

  async function saveDownload(
    track: Track & { artwork?: string },
  ): Promise<AudioResult> {
    if (!user) return { error: "Acceso bloqueado." };
    const owner = user;
    try {
      const saved = await native.downloadTrack(track);
      if (!user || user !== owner) return { error: "Acceso bloqueado." };
      cache.set(track.id, {
        expires: Date.now() + 60 * 60 * 1000,
        value: Promise.resolve({ sources: [saved.uri] }),
      });
      update?.();
      return { url: saved.uri };
    } catch (error) {
      return {
        error:
          error instanceof Error && error.message
            ? error.message
            : "No se pudo descargar la canción. Revisa tu conexión.",
      };
    }
  }

  const lookup = (q: string) => find(q).catch(() => []);
  const noop = () => {};
  const unsupported = async () => {
    throw Error("Operación no disponible en Android");
  };

  return {
    native,
    electron: "",
    chromium: "Android",
    async appVersion() {
      return native.getAppVersion().catch(() => __APP_VERSION__);
    },
    async installUpdate(signedUrl): Promise<InstallUpdateResult> {
      if (!user) return { error: "Acceso bloqueado." };
      if (
        !isAllowedSupabaseReleaseUrl(
          signedUrl,
          import.meta.env.VITE_SUPABASE_URL,
        )
      ) {
        return { error: "Origen de actualización no permitido." };
      }
      try {
        return await native.downloadAndInstallUpdate(signedUrl);
      } catch (err) {
        return {
          error:
            err instanceof Error && err.message
              ? err.message
              : "No se pudo descargar la actualización.",
        };
      }
    },
    async resumePendingUpdate() {
      if (!user) return { status: "none" as const };
      return native
        .installPendingUpdate()
        .catch(() => ({ status: "none" as const }));
    },
    cancelUpdate() {
      native.cancelUpdateDownload();
    },
    onUpdateProgress(callback) {
      return native.onUpdateProgress(callback);
    },
    async verifyAccess(token, id) {
      const check = ++revision;
      const wasApprovedForSameUser = user === id;
      const { data, error: authError } = await supabase.auth.getUser(token);
      if (authError) {
        const status =
          "status" in authError && typeof authError.status === "number"
            ? authError.status
            : 0;
        const isTransient =
          authError.name === "AuthRetryableFetchError" ||
          status === 0 ||
          status === 429 ||
          status >= 500;
        if (wasApprovedForSameUser && isTransient) {
          await native.unlock().catch(() => {});
          return check === revision;
        }
        return false;
      }
      if (data.user?.id !== id) return false;
      const profile = await supabase
        .from("profiles")
        .select("status")
        .eq("id", id)
        .single();
      if (check !== revision) return false;
      if (profile.error) {
        const code =
          typeof profile.error.code === "string" ? profile.error.code : "";
        const explicitDeny =
          code === "PGRST301" ||
          code === "PGRST302" ||
          code === "42501" ||
          code === "PGRST116";
        if (wasApprovedForSameUser && !explicitDeny) {
          await native.unlock().catch(() => {});
          return true;
        }
        return false;
      }
      if (profile.data?.status !== "approved") return false;
      user = id;
      await native.unlock().catch(() => {});
      return true;
    },
    async lockAccess() {
      revision++;
      user = "";
      cache.clear();
      results.clear();
      knownMeta.clear();
      jobs.clear();
      document.querySelectorAll("audio").forEach((a) => {
        a.pause();
        a.removeAttribute("src");
        a.load();
      });
      native.stop(true);
    },
    async copyPlaylist(code) {
      await Clipboard.write({ string: "hiromusic://playlist/" + code });
    },
    async pendingLink() {
      const link = pending;
      pending = "";
      return link;
    },
    onLink(callback) {
      links = callback;
      return () => {
        links = undefined;
      };
    },
    async traySettings() {
      return false;
    },
    trayState: noop,
    onTray: () => noop,
    async identify(bytes) {
      if (!user) return { error: "Acceso bloqueado." };
      try {
        return await identifyAndroid(bytes);
      } catch {
        return {
          error:
            "No se pudo consultar el servicio de reconocimiento. Comprueba tu conexión.",
        };
      }
    },
    async lyrics(track) {
      return lyrics(track).catch(() => ({
        error: "No se pudieron consultar las letras.",
      }));
    },
    radio: async (track: Track) => {
      const nativeItems = await native.radioCatalog(track).catch(() => []);
      if (nativeItems.length) {
        const mapped = nativeItems
          .filter(
            (t) =>
              t.id !== track.id &&
              t.duration > 0 &&
              t.duration < 600 &&
              !/\b(intro|outro|concert|concierto|session|sesion)\b/i.test(
                normalize(t.title),
              ),
          )
          .map((item) => ({
            id: item.id,
            title: item.title,
            channel: item.channel,
            duration: item.duration,
            ...(item.artwork ? { artwork: item.artwork } : {}),
          }));
        rememberMeta(mapped);
        if (mapped.length) return mapped;
      }
      const primaryArtist = track.channel
        .replace(/\s*-\s*Topic$/i, "")
        .split(/\s*(?:,|&|\bfeat\.?\b|\bft\.?\b|\bx\b)\s*/i)[0]
        .trim();
      return lookup(primaryArtist || track.title).then((items) =>
        items.filter(
          (t) =>
            t.id !== track.id &&
            t.duration &&
            t.duration < 600 &&
            !/\b(intro|outro|concert|concierto|session|sesion)\b/i.test(
              normalize(t.title),
            ),
        ),
      );
    },
    lookup,
    async search(query: string, mode: SearchMode = "songs") {
      try {
        return { entries: await find(query, mode) };
      } catch {
        return { error: "YouTube no respondió. Vuelve a intentarlo." };
      }
    },
    cancelSearch: noop,
    play,
    prepare: play,
    warm(id) {
      void play(id);
    },
    cancelWarm: noop,
    cancelPrepare: noop,
    cancelPlay: noop,
    async download(id: string) {
      const meta = knownMeta.get(id) ?? {
        id,
        title: "",
        channel: "",
        duration: null,
      };
      return saveDownload(meta);
    },
    downloadTrack: saveDownload,
    async deleteDownload(id: string) {
      if (!user) return false;
      const deleted = await native.deleteDownload(id).catch(() => false);
      cache.delete(id);
      update?.();
      return deleted;
    },
    onUpdated(callback) {
      update = callback;
      return () => {
        update = undefined;
      };
    },
    async library() {
      if (!user) return { downloads: [], playlists: [] };
      const rawDownloads = await native.listDownloads().catch(() => []);
      const downloads: DownloadedTrack[] = rawDownloads.map((entry) => {
        const artwork = entry.coverPath
          ? Capacitor.convertFileSrc(entry.coverPath)
          : entry.thumbnail;
        return {
          id: entry.youtubeId,
          title: entry.title,
          channel: entry.artist,
          duration: entry.duration > 0 ? entry.duration : null,
          ...(artwork ? { artwork } : {}),
          sizeBytes: entry.sizeBytes,
        };
      });
      rememberMeta(downloads);
      return { downloads, playlists: lists() };
    },
    async importList(url, name) {
      const owner = user;
      if (!owner) return { error: "Acceso bloqueado." };
      try {
        const parsed = new URL(url.trim());
        if (parsed.protocol !== "https:") {
          return { error: "Pega un enlace HTTPS de una playlist pública." };
        }
        if (
          [
            "youtube.com",
            "www.youtube.com",
            "music.youtube.com",
            "m.youtube.com",
            "youtu.be",
          ].includes(parsed.hostname.toLowerCase())
        ) {
          const listParam = parsed.searchParams.get("list");
          if (!listParam || !/^[\w-]{10,100}$/.test(listParam)) {
            return {
              error: "Falta el identificador de la playlist de YouTube.",
            };
          }
          const canonicalLink =
            "https://www.youtube.com/playlist?list=" + listParam;
          const items = lists();
          const existing = items.find((l) => l.link === canonicalLink);
          if (existing) return { id: existing.id };
          const yt = await native.importYouTubePlaylist(canonicalLink);
          if (!owner || owner !== user) throw Error();
          if (!yt.entries.length) {
            return { error: "La playlist no contiene pistas disponibles." };
          }
          const list: Playlist = {
            id: Date.now(),
            name: name.trim() || yt.name,
            source: "youtube",
            link: canonicalLink,
            entries: yt.entries.map((item) => ({
              id: item.id,
              title: item.title,
              channel: item.channel,
              duration: item.duration,
              ...(item.artwork ? { artwork: item.artwork } : {}),
            })),
          };
          persist([...items, list]);
          return { id: list.id };
        }

        const id = playlistId(parsed);
        if (!id)
          return {
            error:
              "Usa una playlist pública de Spotify, YouTube o un código de Hiro Music.",
          };
        const html = await get("https://open.spotify.com/embed/playlist/" + id);
        if (!html) throw Error();
        const data = parseEmbed(
          typeof html === "string" ? html : JSON.stringify(html),
          id,
        );
        if (!owner || owner !== user) throw Error();
        const items = lists();
        const existing = items.find(
          (l) => l.link && playlistId(new URL(l.link)) === id,
        );
        if (existing) return { id: existing.id, limited: data.limited };
        const list = {
          id: Date.now(),
          name: name.trim() || data.name,
          source: "spotify" as const,
          link: "https://open.spotify.com/playlist/" + id,
          entries: data.entries,
        };
        persist([...items, list]);
        return { id: list.id, limited: data.limited };
      } catch {
        return {
          error: "No se pudo leer la playlist. Comprueba que sea pública.",
        };
      }
    },
    async openList(id) {
      const url = lists().find((l) => l.id === id)?.link;
      if (url && playlistId(new URL(url))) window.open(url, "_blank");
    },
    async matchList(id, refresh = false) {
      if (!user || jobs.has(id)) return;
      const owner = user;
      const list = lists().find((l) => l.id === id);
      if (!list) return;
      const prefs = readPreferences();
      jobs.add(id);
      try {
        for (const [position, entry] of list.entries.entries()) {
          if (
            entry.id !== null ||
            entry.match?.selected ||
            (!refresh && entry.match)
          )
            continue;
          const options = await search(
            entry.title + " " + entry.channel,
            "songs",
            {
              title: entry.title,
              artist: entry.channel,
              durationMs: entry.durationMs,
            },
            catalogLookup,
          ).catch(() => []);
          if (user !== owner || !jobs.has(id)) return;
          const items = lists();
          const row = items.find((l) => l.id === id)?.entries[position];
          if (!row || row.id !== null || row.match?.manual) continue;
          const prefKey =
            normalize(entry.title) + "::" + normalize(entry.channel);
          const preferred = prefs[prefKey]
            ? options.find(
                (o) =>
                  o.id === prefs[prefKey] &&
                  (o.matchScore === undefined || o.matchScore >= 0),
              )
            : undefined;
          const best = bestVersions(options, entry.durationMs);
          row.match = {
            options,
            manual: false,
            selected: preferred ?? (best.length === 1 ? best[0] : undefined),
          };
          persist(items);
        }
      } finally {
        jobs.delete(id);
      }
    },
    async choose(id, position, version) {
      const items = lists();
      const entry = items.find((l) => l.id === id)?.entries[position];
      if (!entry || entry.id !== null || !entry.match) throw Error();
      const selected = entry.match.options.find((t) => t.id === version);
      if (!selected) throw Error();
      entry.match = { ...entry.match, selected, manual: true };
      persist(items);
    },
    async prefer(track: Track) {
      if (!user) return;
      const prefs = readPreferences();
      const prefKey = normalize(track.title) + "::" + normalize(track.channel);
      prefs[prefKey] = track.id;
      try {
        localStorage.setItem(prefsKey(), JSON.stringify(prefs));
      } catch {
        /* Almacenamiento lleno */
      }
    },
    edit: unsupported,
    remove: unsupported,
    addMany: unsupported,
    create: unsupported,
    add: unsupported,
  };
}
