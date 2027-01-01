import { isApproved, onLock } from "./access";
import {
  app,
  ipcMain,
  protocol,
  net,
  type BrowserWindow,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from "electron";
import {
  connectPlayer,
  directSources,
  nativeSources,
  StreamResolver,
} from "./streams";
import { StreamWorker } from "./worker";
import { runYtDlp, jsRuntime, ffmpegPath as ffmpeg } from "./tools";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { Store, isTrack, validId as valid } from "./store";

export type Track = {
  id: string;
  title: string;
  channel: string;
  duration: number | null;
};
export type AudioResult = { url: string } | { error: string };
export type Playback = { sources: string[] } | { error: string };

function audioSources(raw: string): string[] {
  const formats: unknown = JSON.parse(raw);
  if (!Array.isArray(formats)) return [];
  const sources = new Map<string, { url: string; score: number }>();
  for (const item of formats as unknown[]) {
    if (!item || typeof item !== "object") continue;
    const format = item as Record<string, unknown>;
    if (
      format.vcodec !== "none" ||
      format.protocol !== "https" ||
      format.has_drm ||
      typeof format.url !== "string" ||
      typeof format.acodec !== "string" ||
      !["webm", "m4a"].includes(String(format.ext))
    )
      continue;
    const url = URL.parse(format.url);
    if (
      url?.protocol !== "https:" ||
      !url.hostname.endsWith(".googlevideo.com")
    )
      continue;
    const opus = format.ext === "webm" && format.acodec === "opus";
    const aac = format.ext === "m4a" && format.acodec.startsWith("mp4a");
    if (!opus && !aac) continue;
    const bitrate = typeof format.abr === "number" ? format.abr : 0;
    const score = (opus ? 1 : 0) + Math.min(bitrate, 160);
    const key = opus ? "opus" : "aac";
    if (score > (sources.get(key)?.score ?? -1))
      sources.set(key, { url: url.href, score });
  }
  return [...sources.values()]
    .sort((a, b) => b.score - a.score)
    .map((item) => item.url);
}
const run = promisify(execFile);
function extract(id: string, args: string[], signal: AbortSignal) {
  return runYtDlp(
    [
      "--no-playlist",
      "--js-runtimes",
      jsRuntime,
      "--socket-timeout",
      "10",
      "-f",
      "bestaudio[protocol=https]",
      "--no-progress",
      ...args,
      "--",
      "https://www.youtube.com/watch?v=" + id,
    ],
    signal,
    args.includes("--skip-download") ? 30000 : 600000,
  );
}
async function download(root: string, id: string, signal: AbortSignal) {
  const tmp = await mkdtemp(join(root, "tmp-"));
  try {
    const source = join(tmp, "source");
    const { stdout } = await extract(
      id,
      ["--print", "after_move:%(.{title,channel,duration})j", "-o", source],
      signal,
    );
    const info = JSON.parse(stdout) as Record<string, unknown>;
    if (typeof info.title !== "string" || !ffmpeg) throw new Error();
    const track: Track = {
      id,
      title: info.title,
      channel: typeof info.channel === "string" ? info.channel : "YouTube",
      duration:
        typeof info.duration === "number" ? Math.round(info.duration) : null,
    };
    const file = join(tmp, "audio.mp3");
    await run(
      ffmpeg,
      [
        "-nostdin",
        "-v",
        "error",
        "-xerror",
        "-i",
        source,
        "-map",
        "0:a:0",
        "-vn",
        "-c:a",
        "libmp3lame",
        "-q:a",
        "2",
        file,
      ],
      { shell: false, windowsHide: true, signal, timeout: 300000 },
    );
    if (!(await stat(file)).size) throw new Error();
    await writeFile(join(tmp, "track.json"), JSON.stringify(track));
    await rm(source);
    signal.throwIfAborted();
    await rename(tmp, join(root, id));
    return track;
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

export async function registerAudio(win: BrowserWindow, store: Store) {
  const root = join(app.getPath("userData"), "downloads");
  const file = (id: string) => join(root, id, "audio.mp3");
  const exists = async (id: string) =>
    await stat(file(id)).then(
      (s) => s.isFile() && s.size > 0,
      () => false,
    );
  const local = (id: string) => "hiromusic://audio/" + id;
  const trusted = (e: IpcMainEvent | IpcMainInvokeEvent) =>
    isApproved(win) &&
    e.sender === win.webContents &&
    e.senderFrame === win.webContents.mainFrame;
  const jobs = new Map<string, AbortController>();
  void connectPlayer().catch(() => {});
  const worker = new StreamWorker();
  const streams = new StreamResolver(async (id, signal, refresh) => {
    if (!refresh) {
      const direct = await directSources(id, signal);
      if (direct.length) return direct;
      const sources = await nativeSources(id, signal).catch(() => []);
      signal.throwIfAborted();
      if (sources.length) return sources;
      const raw = await worker.resolve(id, signal).catch(() => "");
      signal.throwIfAborted();
      if (raw) return audioSources(raw);
    }
    const { stdout } = await extract(
      id,
      [
        "--skip-download",
        "--no-warnings",
        "--no-check-formats",
        "--extractor-args",
        "youtube:skip=hls,dash",
        "--print",
        "%(formats.:.{url,acodec,vcodec,protocol,ext,has_drm,abr})j",
      ],
      signal,
    );
    return audioSources(stdout);
  });
  let play: AbortController | undefined;
  let preparation: AbortController | undefined;
  const routes = new Map<string, string>();
  function route(source: string) {
    const key = "hiromusic://stream/" + randomUUID();
    routes.set(key, source);
    if (routes.size > 256) routes.delete(routes.keys().next().value!);
    return key;
  }
  async function fetchGoogleVideoStream(
    initialUrl: string,
    range: string | null,
    signal: AbortSignal,
  ): Promise<Response | null> {
    let target = initialUrl;
    for (let hop = 0; hop <= 3; hop++) {
      const res = await net
        .fetch(target, {
          signal,
          redirect: "manual",
          headers: range ? { range } : {},
        })
        .catch(() => null);
      if (!res) return null;
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) return null;
        const nextUrl = URL.parse(location, target);
        if (
          !nextUrl ||
          nextUrl.protocol !== "https:" ||
          !nextUrl.hostname.endsWith(".googlevideo.com")
        ) {
          return null;
        }
        target = nextUrl.href;
        continue;
      }
      return res;
    }
    return null;
  }
  protocol.handle("hiromusic", async (req) => {
    if (!isApproved(win)) return new Response(null, { status: 403 });
    const remote = routes.get(req.url);
    if (remote) {
      routes.delete(req.url);
      routes.set(req.url, remote);
      const range = req.headers.get("range");
      const upstream = await fetchGoogleVideoStream(remote, range, req.signal);
      if (!upstream) return new Response(null, { status: 502 });
      const headers = new Headers({ "Access-Control-Allow-Origin": "*" });
      for (const key of [
        "content-type",
        "accept-ranges",
        "content-length",
        "content-range",
      ]) {
        const value = upstream.headers.get(key);
        if (value) headers.set(key, value);
      }
      return new Response(upstream.body, { status: upstream.status, headers });
    }
    const id = new URL(req.url).pathname.slice(1);
    if (!valid(id) || req.url !== local(id) || !(await exists(id)))
      return new Response(null, { status: 404 });
    const { size } = await stat(file(id));
    const range = req.headers.get("range");
    const match = range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = match ? Number(match[1]) : 0;
    const end = match?.[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    if ((range && !match) || start > end)
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": "bytes */" + size },
      });
    const headers = new Headers({
      "Content-Type": "audio/mpeg",
      "Access-Control-Allow-Origin": "*",
      "Accept-Ranges": "bytes",
      "Content-Length": String(end - start + 1),
    });
    if (match) headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    const stream = createReadStream(file(id), { start, end });
    return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, {
      status: match ? 206 : 200,
      headers,
    });
  });
  await mkdir(root, { recursive: true });
  const saved = new Set<string>();
  for (const item of store.downloads()) {
    if (await exists(item.id)) saved.add(item.id);
    else store.status(item.id, "missing");
  }
  for (const id of await readdir(root)) {
    if (!valid(id) || saved.has(id) || !(await exists(id))) continue;
    const item: unknown = await readFile(
      join(root, id, "track.json"),
      "utf8",
    ).then(
      (s) => JSON.parse(s),
      () => null,
    );
    if (isTrack(item) && item.id === id) store.complete(item);
  }
  let warmGeneration = 0;
  ipcMain.on("audio:warm", async (e, id: unknown) => {
    const generation = warmGeneration;
    if (
      trusted(e) &&
      valid(id) &&
      !(await exists(id)) &&
      !win.isDestroyed() &&
      generation === warmGeneration
    )
      streams.warm(id);
  });
  ipcMain.on("audio:cancelWarm", (e) => {
    if (trusted(e)) {
      warmGeneration++;
      streams.cancelWarm();
    }
  });
  ipcMain.on("audio:cancel", (e) => {
    if (trusted(e)) play?.abort();
  });
  ipcMain.on("audio:cancelPrepare", (e) => {
    if (trusted(e)) preparation?.abort();
  });
  ipcMain.handle(
    "audio:play",
    async (
      e,
      id: unknown,
      prepare: unknown = false,
      refresh: unknown = false,
    ): Promise<Playback> => {
      if (
        !trusted(e) ||
        !valid(id) ||
        typeof prepare !== "boolean" ||
        typeof refresh !== "boolean"
      )
        return { error: "Pista inválida." };
      const controller = new AbortController();
      if (prepare) {
        preparation?.abort();
        preparation = controller;
      } else {
        play?.abort();
        play = controller;
      }
      try {
        if (await exists(id)) return { sources: [local(id)] };
        controller.signal.throwIfAborted();
        const sources = await streams.resolve(id, controller.signal, refresh);
        if (!sources.length)
          return {
            error: "Este vídeo no ofrece audio compatible con Hiro Music.",
          };
        controller.signal.throwIfAborted();
        return { sources: sources.map(route) };
      } catch (error) {
        if (controller.signal.aborted)
          return { error: "Reproducción cancelada." };
        const detail =
          error instanceof Error && "stderr" in error
            ? String(error.stderr)
            : "";
        if (
          /private video|video unavailable|sign in|age.restricted|members.only|not available in your country/i.test(
            detail,
          )
        )
          return {
            error:
              "YouTube restringe el acceso a este vídeo o ya no está disponible.",
          };
        if (/requested format is not available|no video formats/i.test(detail))
          return {
            error:
              "YouTube no ofrece un formato de audio compatible para este vídeo.",
          };
        return {
          error:
            "No se pudo reproducir la pista. Comprueba la conexión o elige otra versión.",
        };
      }
    },
  );
  ipcMain.handle(
    "audio:download",
    async (e, id: unknown): Promise<AudioResult> => {
      if (!trusted(e) || !valid(id)) return { error: "Pista inválida." };
      if (jobs.has(id)) return { error: "Descarga en curso." };
      const controller = new AbortController();
      jobs.set(id, controller);
      try {
        await mkdir(root, { recursive: true });
        if (!(await exists(id))) {
          store.status(id, "pending");
          const track = await download(root, id, controller.signal);
          store.complete(track);
        }
        return { url: local(id) };
      } catch {
        if (!win.isDestroyed()) store.status(id, "failed");
        return {
          error:
            "No se pudo descargar o convertir el audio. Vuelve a intentarlo.",
        };
      } finally {
        jobs.delete(id);
      }
    },
  );
  onLock(win, () => {
    play?.abort();
    preparation?.abort();
    streams.cancelWarm();
    routes.clear();
    jobs.forEach((job) => job.abort());
  });
  win.once("closed", () => {
    play?.abort();
    preparation?.abort();
    streams.cancelWarm();
    worker.stop();
    ipcMain.removeAllListeners("audio:warm");
    ipcMain.removeAllListeners("audio:cancelWarm");
    jobs.forEach((job) => job.abort());
    protocol.unhandle("hiromusic");
    ipcMain.removeAllListeners("audio:cancel");
    ipcMain.removeAllListeners("audio:cancelPrepare");
    for (const name of ["play", "download"])
      ipcMain.removeHandler("audio:" + name);
  });
}
