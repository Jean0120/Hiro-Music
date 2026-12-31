import { build, Platform, Arch } from "electron-builder";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import ffmpeg from "ffmpeg-static";

if (process.platform !== "win32" || process.arch !== "x64" || !ffmpeg)
  throw new Error("Se requiere Windows x64 con FFmpeg.");
const directory = ".tools/packaging";
await mkdir(directory, { recursive: true });
const executable = join(directory, "yt-dlp.exe");
const checksum =
  "4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6";
const binary = await readFile(executable).catch(async (error) => {
  if (error.code !== "ENOENT") throw error;
  const response = await globalThis.fetch(
    "https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp.exe",
  );
  if (!response.ok) throw new Error("No se pudo obtener yt-dlp.");
  return globalThis.Buffer.from(await response.arrayBuffer());
});
if (createHash("sha256").update(binary).digest("hex") !== checksum)
  throw new Error("La suma de yt-dlp no coincide.");
await writeFile(executable, binary);
execFileSync("python", [
  "-I",
  "-S",
  "-c",
  "from pathlib import Path; assert all((Path('.tools') / name / '__init__.py').is_file() for name in ('yt_dlp', 'yt_dlp_ejs')), 'Run npm run setup:youtube first'",
]);
const python = execFileSync(
  "python",
  ["-I", "-S", "-c", "import sys; print(sys.base_prefix)"],
  { encoding: "utf8" },
).trim();
const icon = join(directory, "hiro.ico");
const png = execFileSync(ffmpeg, [
  "-v",
  "error",
  "-i",
  "src/assets/hiro-logo-simple.jpeg",
  "-vf",
  "scale=256:256",
  "-frames:v",
  "1",
  "-f",
  "image2pipe",
  "-vcodec",
  "png",
  "pipe:1",
]);
const header = Buffer.from([
  0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 32, 0, 0, 0, 0, 0, 22, 0, 0, 0,
]);
header.writeUInt32LE(png.length, 14);
await writeFile(icon, Buffer.concat([header, png]));
await build({
  targets: Platform.WINDOWS.createTarget(["nsis"], Arch.x64),
  publish: "never",
  config: {
    appId: "personal.hiromusic.player",
    productName: "Hiro Music",
    executableName: "Hiro Music",
    directories: { output: "release" },
    files: [
      "out/**/*",
      "package.json",
      "!node_modules/ffmpeg-static/ffmpeg.exe",
    ],
    extraResources: [
      { from: "scripts/stream-worker.py", to: "tools/stream-worker.py" },
      {
        from: ".tools",
        to: "tools",
        filter: ["yt_dlp/**/*", "yt_dlp_ejs/**/*", "!**/__pycache__/**"],
      },
      {
        from: python,
        to: "tools/python",
        filter: [
          "python.exe",
          "python*.dll",
          "vcruntime*.dll",
          "LICENSE.txt",
          "DLLs/**/*",
          "Lib/**/*",
          "!Lib/site-packages/**",
          "!Lib/test/**",
          "!**/__pycache__/**",
        ],
      },
      {
        from: "src/assets/hiro-logo-simple.jpeg",
        to: "assets/hiro-logo-simple.jpeg",
      },
      { from: executable, to: "tools/yt-dlp.exe" },
      { from: ffmpeg, to: "tools/ffmpeg.exe" },
      { from: process.execPath, to: "tools/node.exe" },
    ],
    win: {
      icon,
      signAndEditExecutable: true,
      artifactName: "Hiro-Music-Setup-${version}-x64.exe",
    },
    nsis: {
      guid: "61204480-f10b-5421-92a5-40d8f13e544b",
      perMachine: false,
      oneClick: true,
      createDesktopShortcut: true,
      createStartMenuShortcut: true,
      shortcutName: "Hiro Music",
      deleteAppDataOnUninstall: false,
      runAfterFinish: false,
    },
  },
});
