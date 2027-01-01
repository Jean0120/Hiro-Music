import { isApproved } from "./access";
import YTMusic from "ytmusic-api";
import { ipcMain, type BrowserWindow } from "electron";
import { validId, isTrack } from "./store";
import { normalizeLines, parseLrc, type LyricLine } from "../lyrics";
import {
  normalize,
  studioResults,
  requestedVariants,
  type Candidate,
  type SearchMode,
} from "./studio";
import type { Track } from "./audio";

let client: Promise<YTMusic> | undefined;
export type LyricsResult =
  { lines: LyricLine[]; plain?: string } | { error: string };

async function fromLrc(track: Track): Promise<LyricsResult> {
  const artist = track.channel.replace(/\s*-\s*Topic$/i, "").trim();
  const title = track.title
    .replace(/\s*[([](?:official audio|audio oficial)[)\]]/gi, "")
    .trim();
  const params = new URLSearchParams({
    artist_name: artist,
    track_name: title,
  });
  const request = async (path: string) => {
    const res = await fetch("https://lrclib.net/api/" + path + "?" + params, {
      signal: AbortSignal.timeout(4500),
      headers: { "User-Agent": "Hiro Music/1.2.0 (personal desktop player)" },
      redirect: "error",
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error();
    return (await res.json()) as unknown;
  };
  let row: unknown;
  if (track.duration && track.duration <= 3600) {
    params.set("duration", String(Math.round(track.duration)));
    row = await request("get");
    params.delete("duration");
  }
  if (!row) {
    const results = await request("search");
    if (Array.isArray(results))
      row = results
        .filter(
          (item) =>
            item &&
            typeof item.trackName === "string" &&
            normalize(item.trackName) === normalize(title) &&
            typeof item.artistName === "string" &&
            normalize(item.artistName) === normalize(artist) &&
            (!track.duration || Math.abs(item.duration - track.duration) <= 5),
        )
        .sort(
          (a, b) =>
            Number(!!b.syncedLyrics) - Number(!!a.syncedLyrics) ||
            Math.abs(a.duration - (track.duration ?? 0)) -
              Math.abs(b.duration - (track.duration ?? 0)),
        )[0];
  }
  if (!row || typeof row !== "object") return { lines: [] };
  const data = row as Record<string, unknown>;
  return {
    lines:
      typeof data.syncedLyrics === "string" ? parseLrc(data.syncedLyrics) : [],
    plain:
      typeof data.plainLyrics === "string"
        ? data.plainLyrics.trim()
        : undefined,
  };
}

export function registerLyrics(win: BrowserWindow) {
  ipcMain.handle(
    "music:lyrics",
    async (event, track: unknown): Promise<LyricsResult> => {
      if (
        !isApproved(win) ||
        event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame ||
        !isTrack(track)
      )
        return { error: "Identificador de canción inválido." };
      const lrc = await fromLrc(track).catch(() => null);
      if (lrc && "lines" in lrc && lrc.lines.length) return lrc;
      try {
        const music = await connect();
        const lines = normalizeLines(await music.getTimedLyrics(track.id));
        if (lines.length) return { lines };
        if (lrc && "plain" in lrc && lrc.plain) return lrc;
        return {
          lines: [],
          plain: (await music.getLyrics(track.id))?.join("\n"),
        };
      } catch {
        if (lrc && "plain" in lrc && lrc.plain) return lrc;
        return {
          error: "No se pudo consultar la letra. Comprueba la conexión.",
        };
      }
    },
  );
  ipcMain.handle(
    "music:radio",
    async (event, track: unknown): Promise<Candidate[]> => {
      if (
        !isApproved(win) ||
        event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame ||
        !isTrack(track) ||
        !validId(track.id)
      )
        return [];
      const music = await connect();
      const songs = await music.getUpNexts(track.id).catch(() => []);
      const clean = (items: unknown) =>
        studioResults(parse(items, "song"), "").filter(
          (t) =>
            t.id !== track.id &&
            t.duration &&
            t.duration < 600 &&
            !/\b(intro|outro|concert|concierto|session|sesion)\b/i.test(
              normalize(t.title),
            ),
        );
      const related = clean(songs);
      if (related.length) return related;
      return clean(
        await music.searchSongs(track.channel.replace(/\s*-\s*Topic$/i, "")),
      );
    },
  );
  win.once("closed", () => ipcMain.removeHandler("music:radio"));
  win.once("closed", () => ipcMain.removeHandler("music:lyrics"));
}
function connect() {
  client ??= new YTMusic()
    .initialize({
      timeout: 4000,
      retry: { retries: 0 },
      cache: { ttl: 60000, size: 32 },
    })
    .catch((error) => {
      client = undefined;
      throw error;
    });
  return client;
}

function parse(raw: unknown, category: "song" | "video"): Candidate[] {
  if (!Array.isArray(raw)) throw new Error("Catálogo inválido");
  const entries: Candidate[] = [];
  for (const value of raw as unknown[]) {
    if (!value || typeof value !== "object") continue;
    const item = value as Record<string, unknown>;
    if (
      typeof item.videoId !== "string" ||
      !/^[\w-]{11}$/.test(item.videoId) ||
      typeof item.name !== "string" ||
      !item.name.trim()
    )
      continue;
    const artist = item.artist;
    const channel =
      artist &&
      typeof artist === "object" &&
      "name" in artist &&
      typeof artist.name === "string"
        ? artist.name
        : "YouTube Music";
    const images = Array.isArray(item.thumbnails)
      ? (item.thumbnails as unknown[])
      : [];
    let artwork: string | undefined;
    let bestSize = Infinity;
    for (const image of images) {
      if (
        !image ||
        typeof image !== "object" ||
        !("url" in image) ||
        typeof image.url !== "string"
      )
        continue;
      const url = URL.parse(image.url);
      if (
        !url ||
        url.protocol !== "https:" ||
        ![
          "yt3.googleusercontent.com",
          "lh3.googleusercontent.com",
          "i.ytimg.com",
        ].includes(url.hostname)
      )
        continue;
      artwork ??= url.href;
      if (
        "width" in image &&
        "height" in image &&
        image.width === image.height &&
        typeof image.width === "number" &&
        image.width >= 100 &&
        image.width < bestSize
      ) {
        bestSize = image.width;
        artwork = url.href;
      }
    }
    entries.push({
      id: item.videoId,
      title: item.name,
      channel,
      category,
      artwork,
      duration:
        typeof item.duration === "number" &&
        Number.isFinite(item.duration) &&
        item.duration > 0
          ? Math.round(item.duration)
          : null,
    });
  }
  if (raw.length && !entries.length) throw new Error("Resultados inválidos");
  return entries;
}

export async function searchMusic(
  query: string,
  mode: SearchMode,
  signal: AbortSignal,
) {
  const music = await connect();
  signal.throwIfAborted();
  const videos = mode === "all" || requestedVariants(query).length > 0;
  const [songs, clips] = await Promise.all([
    music.searchSongs(query),
    videos ? music.searchVideos(query) : [],
  ]);
  signal.throwIfAborted();
  return [...parse(songs, "song"), ...parse(clips, "video")];
}
