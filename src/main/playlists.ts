import { isApproved } from "./access";
import {
  ipcMain,
  shell,
  type BrowserWindow,
  type IpcMainInvokeEvent,
} from "electron";
import { runYtDlp } from "./tools";

import { parseEntries, searchYouTube } from "./search";
import { spotifyTracks, playlistId } from "./spotify";
import { readPublicPlaylist } from "./spotifyWeb";
import {
  isTrack,
  keyFor,
  validId,
  type SpotifyEntry,
  type Store,
} from "./store";

async function youtube(id: string, signal: AbortSignal) {
  const link = "https://www.youtube.com/playlist?list=" + id;
  const { stdout } = await runYtDlp(
    ["--flat-playlist", "--skip-download", "--dump-single-json", "--", link],
    signal,
    90000,
    64 * 1024 * 1024,
  );
  const entries = parseEntries(stdout);
  const data = JSON.parse(stdout) as { title?: unknown };
  return {
    link,
    name: typeof data.title === "string" ? data.title : "YouTube",
    entries,
  };
}
export function registerPlaylists(win: BrowserWindow, store: Store) {
  let active: AbortController | undefined;
  const trusted = (e: IpcMainInvokeEvent) =>
    isApproved(win) &&
    e.sender === win.webContents &&
    e.senderFrame === win.webContents.mainFrame;
  const matching = new AbortController();
  const pending = new Map<string, SpotifyEntry>();
  let running = false;
  async function processQueue() {
    if (running) return;
    running = true;
    try {
      for (const [key, song] of pending) {
        if (matching.signal.aborted) break;
        try {
          const result = await searchYouTube(
            {
              title: song.title,
              artist: song.channel,
              durationMs: song.durationMs,
            },
            matching.signal,
          );
          if (matching.signal.aborted) break;
          if ("entries" in result) store.resolve(song, result.entries);
          else store.resolve(song, [], result.error);
        } catch {
          if (matching.signal.aborted) break;
          store.resolve(song, [], "No se pudo consultar YouTube.");
        }
        pending.delete(key);
        if (!win.isDestroyed()) win.webContents.send("lists:updated");
      }
    } finally {
      running = false;
    }
  }
  function matchList(id: number, refresh = false) {
    const list = store
      .library()
      .playlists.find((item) => item.id === id && item.source === "spotify");
    for (const song of list?.entries ?? []) {
      if (song.id === null && (refresh || !song.match))
        pending.set(keyFor(song), song);
    }
    void processQueue();
  }
  ipcMain.handle("lists:match", (e, id: unknown, refresh: unknown) => {
    if (
      trusted(e) &&
      typeof id === "number" &&
      Number.isSafeInteger(id) &&
      typeof refresh === "boolean"
    )
      matchList(id, refresh);
  });
  ipcMain.handle(
    "lists:choose",
    (e, id: unknown, position: unknown, version: unknown) => {
      if (
        !trusted(e) ||
        typeof id !== "number" ||
        !Number.isSafeInteger(id) ||
        typeof position !== "number" ||
        !Number.isSafeInteger(position) ||
        position < 0 ||
        !validId(version)
      )
        throw new Error("Versión inválida.");
      const song = store
        .library()
        .playlists.find((item) => item.id === id && item.source === "spotify")
        ?.entries[position];
      if (!song || song.id !== null) throw new Error("Pista inválida.");
      store.choose(song, version);
      win.webContents.send("lists:updated");
    },
  );
  ipcMain.handle("lists:open", (e, id: unknown) => {
    if (!trusted(e) || typeof id !== "number" || !Number.isSafeInteger(id))
      return;
    const list = store.library().playlists.find((item) => item.id === id);
    if (
      list?.source === "spotify" &&
      list.link &&
      /^https:\/\/open\.spotify\.com\/playlist\/[a-zA-Z0-9]{22}$/.test(
        list.link,
      )
    )
      return shell.openExternal(list.link);
  });
  ipcMain.handle("lists:read", (e) => {
    if (trusted(e)) return store.library();
  });
  ipcMain.handle("lists:create", (e, name: unknown) => {
    if (
      !trusted(e) ||
      typeof name !== "string" ||
      !name.trim() ||
      name.length > 100
    )
      throw new Error("Nombre inválido");
    return store.save(name.trim(), "local", null, []);
  });
  ipcMain.handle("lists:add", (e, id: unknown, track: unknown) => {
    if (
      !trusted(e) ||
      typeof id !== "number" ||
      !Number.isSafeInteger(id) ||
      !isTrack(track)
    )
      throw new Error("Pista inválida");
    store.add(id, track);
  });
  ipcMain.handle(
    "lists:edit",
    (e, id: unknown, name: unknown, cover: unknown) => {
      if (
        !trusted(e) ||
        typeof id !== "number" ||
        !Number.isSafeInteger(id) ||
        typeof name !== "string" ||
        !name.trim() ||
        name.length > 100 ||
        (cover !== null &&
          (typeof cover !== "string" ||
            cover.length > 500000 ||
            !/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+=*$/.test(cover)))
      )
        throw new Error("Datos inválidos");
      store.edit(id, name.trim(), cover);
      win.webContents.send("lists:updated");
    },
  );
  ipcMain.handle("lists:remove", (e, id: unknown) => {
    if (!trusted(e) || typeof id !== "number" || !Number.isSafeInteger(id))
      throw new Error("Playlist inválida");
    store.remove(id);
    win.webContents.send("lists:updated");
  });
  ipcMain.handle("lists:addMany", (e, id: unknown, tracks: unknown) => {
    if (
      !trusted(e) ||
      typeof id !== "number" ||
      !Number.isSafeInteger(id) ||
      !Array.isArray(tracks) ||
      tracks.length > 10000 ||
      !tracks.every(isTrack)
    )
      throw new Error("Pistas inválidas");
    const added = store.addMany(id, tracks);
    win.webContents.send("lists:updated");
    return added;
  });
  ipcMain.handle("lists:prefer", (e, track: unknown) => {
    if (trusted(e) && isTrack(track)) store.prefer(track);
  });
  ipcMain.handle("lists:import", async (e, link: unknown, name: unknown) => {
    if (
      !trusted(e) ||
      typeof link !== "string" ||
      link.length > 2048 ||
      typeof name !== "string" ||
      name.length > 100
    )
      return { error: "Datos inválidos." };
    if (active) return { error: "Ya hay una importación en curso." };
    const url = URL.parse(link.trim());
    if (
      !url ||
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port
    )
      return { error: "Pega un enlace HTTPS de una playlist." };
    const controller = new AbortController();
    active = controller;
    try {
      if (
        [
          "youtube.com",
          "www.youtube.com",
          "music.youtube.com",
          "youtu.be",
          "m.youtube.com",
        ].includes(url.hostname)
      ) {
        const id = url.searchParams.get("list");
        if (!id || !/^[\w-]{10,100}$/.test(id))
          return {
            error: "Falta el identificador de la playlist de YouTube.",
          };
        const list = await youtube(id, controller.signal);
        if (!list.entries.length)
          return { error: "La playlist no contiene vídeos disponibles." };
        return {
          id: store.save(
            name.trim() || list.name,
            "youtube",
            list.link,
            list.entries,
          ),
        };
      }
      const id = playlistId(url);
      if (!id)
        return { error: "Usa un enlace de playlist de Spotify o YouTube." };
      const imported = await spotifyTracks(id, controller.signal, () =>
        readPublicPlaylist(id, controller.signal),
      );
      controller.signal.throwIfAborted();
      const listId = store.save(
        name.trim() || imported.name || "Spotify · " + id.slice(-6),
        "spotify",
        "https://open.spotify.com/playlist/" + id,
        imported.entries,
      );
      matchList(listId, true);
      return { id: listId, limited: imported.limited };
    } catch (error) {
      return {
        error:
          error instanceof Error &&
          /^No se pudo leer la playlist de Spotify/.test(error.message)
            ? error.message
            : "No se pudo importar la playlist. Comprueba el enlace y la conexión.",
      };
    } finally {
      active = undefined;
    }
  });
  win.once("closed", () => {
    active?.abort();
    matching.abort();
    for (const action of [
      "read",
      "edit",
      "remove",
      "addMany",
      "create",
      "add",
      "prefer",
      "import",
      "open",
      "match",
      "choose",
    ])
      ipcMain.removeHandler("lists:" + action);
  });
}
