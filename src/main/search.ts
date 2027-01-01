import { isApproved } from "./access";
import {
  ipcMain,
  type BrowserWindow,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from "electron";
import { MemoryCache } from "./cache";
import { runYtDlp } from "./tools";

import {
  studioResults,
  type Candidate,
  type SpotifyTrack,
  type SearchMode,
} from "./studio";
import { searchMusic } from "./music";
import type { Store } from "./store";
export type SearchResult =
  | {
      entries: {
        id: string;
        description?: string;
        title: string;
        channel: string;
        duration: number | null;
        artwork?: string;
        category?: "song" | "video";
      }[];
    }
  | { error: string };

export function parseEntries(raw: string): Candidate[] {
  const data: unknown = JSON.parse(raw);
  if (
    !data ||
    typeof data !== "object" ||
    !("entries" in data) ||
    !Array.isArray(data.entries)
  )
    throw new Error();
  const entries: Candidate[] = [];
  for (const item of data.entries as unknown[]) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const { id, title, duration } = row;
    if (
      typeof id !== "string" ||
      !/^[\w-]{11}$/.test(id) ||
      typeof title !== "string" ||
      !title.trim()
    )
      continue;
    const channel = row.channel ?? row.uploader;
    entries.push({
      description:
        typeof row.description === "string" ? row.description : undefined,
      id,
      title,
      channel: typeof channel === "string" ? channel : "Canal desconocido",
      duration:
        typeof duration === "number" &&
        Number.isFinite(duration) &&
        duration > 0
          ? duration
          : null,
    });
  }
  if (data.entries.length && !entries.length) throw new Error();
  return entries;
}

const matches = new MemoryCache<Candidate[]>(128);
export async function searchYouTube(
  input: string | SpotifyTrack,
  signal: AbortSignal,
  mode: SearchMode = "songs",
): Promise<SearchResult> {
  signal.throwIfAborted();
  const key = JSON.stringify([mode, input]);
  const cached = matches.get(key);
  if (cached) return { entries: cached.slice() };
  const result = await fetchCandidates(input, signal, mode);
  signal.throwIfAborted();
  // El orden personalizado se aplica sobre una copia al consultar la biblioteca.
  if ("entries" in result && result.entries.length)
    matches.set(key, result.entries.slice());
  return result;
}
async function fetchCandidates(
  input: string | SpotifyTrack,
  signal: AbortSignal,
  mode: SearchMode = "songs",
): Promise<SearchResult> {
  const spotify = typeof input === "string" ? undefined : input;
  const query =
    typeof input === "string" ? input : input.artist + " " + input.title;
  if (!spotify) {
    try {
      const results = await searchMusic(query, mode, signal);
      return { entries: studioResults(results, query, undefined, mode) };
    } catch {
      signal.throwIfAborted();
    }
  }
  const catalog = spotify
    ? searchMusic(
        spotify.artist.split(",")[0] + " " + spotify.title,
        "songs",
        signal,
      ).catch(() => [])
    : Promise.resolve([]);
  const { stdout } = await runYtDlp(
    [
      "--flat-playlist",
      "--dump-single-json",
      "--skip-download",
      "--socket-timeout",
      "8",
      "--",
      "ytsearch20:" + query,
    ],
    signal,
    25000,
  ).catch(async (error) => {
    signal.throwIfAborted();
    if (!(await catalog).length) throw error;
    return { stdout: '{"entries":[]}' };
  });
  return {
    entries: studioResults(
      [...(await catalog), ...parseEntries(stdout)],
      query,
      spotify,
      mode,
    ),
  };
}

export function registerSearch(win: BrowserWindow, store: Store) {
  let active: AbortController | undefined;
  const trusted = (event: IpcMainEvent | IpcMainInvokeEvent) =>
    isApproved(win) &&
    event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame;
  let auxiliary: AbortController | undefined;
  ipcMain.handle("youtube:lookup", async (e, term: unknown) => {
    if (
      !trusted(e) ||
      typeof term !== "string" ||
      !term.trim() ||
      term.length > 200 ||
      /\p{Cc}/u.test(term)
    )
      return [];
    auxiliary?.abort();
    const controller = new AbortController();
    auxiliary = controller;
    const result = await searchYouTube(term.trim(), controller.signal).catch(
      () => null,
    );
    if (!result || !("entries" in result) || controller.signal.aborted)
      return [];
    return store.order(result.entries);
  });
  const cancel = (event: IpcMainEvent) => {
    if (trusted(event)) active?.abort();
  };
  ipcMain.on("youtube:cancel", cancel);
  win.once("closed", () => {
    active?.abort();
    ipcMain.removeListener("youtube:cancel", cancel);
    auxiliary?.abort();
    ipcMain.removeHandler("youtube:lookup");
    ipcMain.removeHandler("youtube:search");
  });
  ipcMain.handle(
    "youtube:search",
    async (event, input: unknown, mode: unknown): Promise<SearchResult> => {
      if (
        !trusted(event) ||
        (mode !== "songs" && mode !== "all") ||
        typeof input !== "string" ||
        !input.trim() ||
        input.length > 200 ||
        /\p{Cc}/u.test(input)
      )
        return { error: "Consulta inválida." };
      active?.abort();
      const controller = new AbortController();
      active = controller;
      try {
        const result = await searchYouTube(
          input.trim(),
          controller.signal,
          mode,
        );
        if ("entries" in result && !controller.signal.aborted)
          store.order(result.entries);
        return result;
      } catch (error) {
        if (controller.signal.aborted) return { error: "Búsqueda cancelada." };
        if (
          error instanceof Error &&
          "code" in error &&
          error.code === "ENOENT"
        )
          return {
            error:
              "No se encontró la herramienta de búsqueda de YouTube. Revisa la instalación.",
          };
        return {
          error:
            "No se pudo consultar YouTube. Revisa la conexión y la instalación de yt-dlp e inténtalo de nuevo.",
        };
      } finally {
        if (active === controller) active = undefined;
      }
    },
  );
}
