import { isApproved } from "./access";
import { desktopCapturer, ipcMain, type BrowserWindow } from "electron";
import { execFile } from "node:child_process";
import { Shazam, s16LEToSamplesArray } from "shazam-api";
import { ffmpegPath } from "./tools";

export type Recognition =
  { title: string; artist: string; cover?: string } | { error: string };
const noMatch = {
  error:
    "No se pudo identificar la canción. Acerca el micrófono o sube el volumen e inténtalo de nuevo.",
};

async function decode(bytes: Uint8Array) {
  return new Promise<Buffer>((resolve, reject) => {
    const child = execFile(
      ffmpegPath!,
      [
        "-v",
        "error",
        "-f",
        "webm",
        "-i",
        "pipe:0",
        "-t",
        "8",
        "-vn",
        "-ar",
        "16000",
        "-ac",
        "1",
        "-f",
        "s16le",
        "pipe:1",
      ],
      {
        encoding: "buffer",
        timeout: 8000,
        maxBuffer: 512000,
        windowsHide: true,
      },
      (error, out) => (error ? reject(error) : resolve(out)),
    );
    child.stdin?.on("error", reject);
    child.stdin?.end(bytes);
  });
}
export async function identify(bytes: Uint8Array): Promise<Recognition> {
  const pcm = await decode(bytes);
  if (pcm.length < 160000) return noMatch;
  const shazam = new Shazam();
  shazam.endpoint.sendRecognizeRequest = async (url, body) => {
    const response = await fetch(url, {
      method: "POST",
      body,
      headers: shazam.endpoint.headers(),
      signal: AbortSignal.timeout(12000),
      redirect: "error",
    });
    if (!response.ok) throw new Error("Servicio no disponible");
    return response.json();
  };
  const result = await shazam.fullRecognizeSong(s16LEToSamplesArray(pcm));
  const song = result?.track;
  if (
    typeof song?.title !== "string" ||
    typeof song.subtitle !== "string" ||
    !song.title.trim() ||
    !song.subtitle.trim()
  )
    return noMatch;
  const url = URL.parse(song.images?.coverart ?? "");
  const cover =
    url?.protocol === "https:" &&
    /^is[1-5]-ssl\.mzstatic\.com$/.test(url.hostname)
      ? url.href
      : undefined;
  return { title: song.title, artist: song.subtitle, cover };
}
export function registerRecognition(win: BrowserWindow) {
  const { webContents: contents } = win;
  const session = contents.session;
  session.setPermissionRequestHandler((sender, permission, allow, details) => {
    allow(
      isApproved(win) &&
        sender === contents &&
        details.isMainFrame &&
        (permission === "display-capture" ||
          (permission === "media" &&
            "mediaTypes" in details &&
            details.mediaTypes?.length === 1 &&
            details.mediaTypes[0] === "audio")),
    );
  });
  session.setDisplayMediaRequestHandler(async (request, respond) => {
    if (
      !isApproved(win) ||
      request.frame !== contents.mainFrame ||
      !request.userGesture ||
      !request.audioRequested ||
      !request.videoRequested
    )
      return respond(null);
    const sources = await desktopCapturer
      .getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } })
      .catch(() => []);
    respond(sources.length ? { video: sources[0], audio: "loopback" } : null);
  });
  let busy = false;
  ipcMain.handle(
    "music:identify",
    async (event, bytes: unknown): Promise<Recognition> => {
      if (
        !isApproved(win) ||
        event.sender !== contents ||
        event.senderFrame !== contents.mainFrame ||
        !ArrayBuffer.isView(bytes) ||
        bytes.byteLength > 1024 * 1024 ||
        bytes.byteLength < 4 ||
        busy
      )
        return { error: "Fragmento inválido o reconocimiento en curso." };
      busy = true;
      try {
        return await identify(
          new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
        );
      } catch {
        return {
          error:
            "No se pudo consultar el servicio de reconocimiento. Comprueba la conexión y reintenta.",
        };
      } finally {
        busy = false;
      }
    },
  );
  win.once("closed", () => {
    ipcMain.removeHandler("music:identify");
    session.setDisplayMediaRequestHandler(null);
    session.setPermissionRequestHandler(null);
  });
}
