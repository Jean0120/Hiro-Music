import { contextBridge, ipcRenderer } from "electron";
import type { SearchResult } from "../main/search";
import type { SearchMode } from "../main/studio";
import type { Track, AudioResult, Playback } from "../main/audio";
import type { Library } from "../main/store";
import type { LyricsResult } from "../main/music";
import type { Recognition } from "../main/recognition";
import type { Action } from "../main/tray";
import type { InstallUpdateResult, UpdateProgress } from "../release";
const runtime = {
  appVersion: (): Promise<string> => ipcRenderer.invoke("update:version"),
  installUpdate: (
    signedUrl: string,
    version: string,
  ): Promise<InstallUpdateResult> =>
    ipcRenderer.invoke("update:install", signedUrl, version),
  resumePendingUpdate: (): Promise<{
    status: "installing" | "permission_required" | "none";
  }> => Promise.resolve({ status: "none" }),
  cancelUpdate: () => ipcRenderer.send("update:cancel"),
  onUpdateProgress: (callback: (progress: UpdateProgress) => void) => {
    const listener = (_event: unknown, progress: UpdateProgress) =>
      callback(progress);
    ipcRenderer.on("update:progress", listener);
    return () => {
      ipcRenderer.off("update:progress", listener);
    };
  },
  copyPlaylist: (code: string): Promise<void> =>
    ipcRenderer.invoke("playlist:copy", code),
  pendingLink: (): Promise<string> => ipcRenderer.invoke("playlist:pending"),
  onLink: (callback: (link: string) => void) => {
    const listener = (_event: unknown, link: string) => callback(link);
    ipcRenderer.on("playlist:link", listener);
    return () => {
      ipcRenderer.off("playlist:link", listener);
    };
  },
  verifyAccess: (token: string, id: string): Promise<boolean> =>
    ipcRenderer.invoke("account:verify", token, id),
  lockAccess: (): Promise<void> => ipcRenderer.invoke("account:lock"),
  traySettings: (value?: boolean): Promise<boolean> =>
    ipcRenderer.invoke("tray:settings", value),
  trayState: (title: string, artist: string, playing: boolean) =>
    ipcRenderer.send("tray:state", title, artist, playing),
  onTray: (callback: (action: Action) => void) => {
    const listener = (_event: unknown, action: Action) => callback(action);
    ipcRenderer.on("tray:action", listener);
    return () => {
      ipcRenderer.off("tray:action", listener);
    };
  },
  identify: (bytes: Uint8Array): Promise<Recognition> =>
    ipcRenderer.invoke("music:identify", bytes),
  lyrics: (track: Track): Promise<LyricsResult> =>
    ipcRenderer.invoke("music:lyrics", track),
  radio: (track: Track): Promise<Track[]> =>
    ipcRenderer.invoke("music:radio", track),
  matchList: (id: number, refresh = false): Promise<void> =>
    ipcRenderer.invoke("lists:match", id, refresh),
  choose: (id: number, position: number, version: string): Promise<void> =>
    ipcRenderer.invoke("lists:choose", id, position, version),
  onUpdated: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on("lists:updated", listener);
    return () => {
      ipcRenderer.removeListener("lists:updated", listener);
    };
  },
  openList: (id: number): Promise<void> => ipcRenderer.invoke("lists:open", id),
  library: (): Promise<Library> => ipcRenderer.invoke("lists:read"),
  edit: (id: number, name: string, cover: string | null): Promise<void> =>
    ipcRenderer.invoke("lists:edit", id, name, cover),
  remove: (id: number): Promise<void> => ipcRenderer.invoke("lists:remove", id),
  addMany: (id: number, tracks: Track[]): Promise<number> =>
    ipcRenderer.invoke("lists:addMany", id, tracks),
  create: (name: string): Promise<number> =>
    ipcRenderer.invoke("lists:create", name),
  add: (id: number, track: Track): Promise<void> =>
    ipcRenderer.invoke("lists:add", id, track),
  prefer: (track: Track): Promise<void> =>
    ipcRenderer.invoke("lists:prefer", track),
  importList: (
    url: string,
    name: string,
  ): Promise<{ id: number; limited?: boolean } | { error: string }> =>
    ipcRenderer.invoke("lists:import", url, name),
  play: (id: string, refresh = false): Promise<Playback> =>
    ipcRenderer.invoke("audio:play", id, false, refresh),
  prepare: (id: string): Promise<Playback> =>
    ipcRenderer.invoke("audio:play", id, true),
  warm: (id: string) => ipcRenderer.send("audio:warm", id),
  cancelWarm: () => ipcRenderer.send("audio:cancelWarm"),
  cancelPrepare: () => ipcRenderer.send("audio:cancelPrepare"),
  download: (id: string): Promise<AudioResult> =>
    ipcRenderer.invoke("audio:download", id),
  cancelPlay: () => ipcRenderer.send("audio:cancel"),
  lookup: (query: string): Promise<Track[]> =>
    ipcRenderer.invoke("youtube:lookup", query),
  search: (query: string, mode: SearchMode = "songs"): Promise<SearchResult> =>
    ipcRenderer.invoke("youtube:search", query, mode),
  cancelSearch: () => ipcRenderer.send("youtube:cancel"),
  electron: process.versions.electron,
  chromium: process.versions.chrome,
};
contextBridge.exposeInMainWorld("runtime", runtime);
export type Runtime = typeof runtime;
