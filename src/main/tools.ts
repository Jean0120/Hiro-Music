import { app } from "electron";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import ffmpeg from "ffmpeg-static";

const directory = app.isPackaged
  ? join(process.resourcesPath, "tools")
  : join(app.getAppPath(), ".tools");
export const ffmpegPath = app.isPackaged
  ? join(directory, "ffmpeg.exe")
  : ffmpeg;
export const jsRuntime = app.isPackaged
  ? "node:" + join(directory, "node.exe")
  : "node";

export function runYtDlp(
  args: string[],
  signal: AbortSignal,
  timeout: number,
  maxBuffer = 4194304,
) {
  const executable = app.isPackaged ? join(directory, "yt-dlp.exe") : "python";
  return promisify(execFile)(
    executable,
    [...(app.isPackaged ? [] : ["-m", "yt_dlp"]), "--ignore-config", ...args],
    {
      cwd: directory,
      windowsHide: true,
      shell: false,
      timeout,
      signal,
      maxBuffer,
      encoding: "utf8",
      env: { ...process.env, PYTHONUTF8: "1" },
    },
  );
}
