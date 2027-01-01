import { app, ipcMain, net, shell, type BrowserWindow } from "electron";
import { createWriteStream } from "node:fs";
import { open, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { isApproved, onLock, trusted } from "./access";
import {
  cleanVersionString,
  isAllowedSupabaseReleaseUrl,
  parseSemver,
  type InstallUpdateResult,
  type UpdateProgress,
} from "../release";

export function registerUpdater(win: BrowserWindow) {
  let activeDownload: AbortController | null = null;
  let activePartPath: string | null = null;

  const cleanupPart = (target: string | null) => {
    if (!target) return;
    void rm(target, { force: true }).catch(() => {});
  };

  const abortActive = () => {
    if (activeDownload) {
      activeDownload.abort();
      activeDownload = null;
    }
    if (activePartPath) {
      cleanupPart(activePartPath);
      activePartPath = null;
    }
  };

  const emitProgress = (progress: UpdateProgress) => {
    if (!win.isDestroyed()) {
      win.webContents.send("update:progress", progress);
    }
  };

  ipcMain.handle("update:version", (event) => {
    if (!trusted(win, event)) return "";
    return app.getVersion();
  });

  ipcMain.on("update:cancel", (event) => {
    if (trusted(win, event)) abortActive();
  });

  ipcMain.handle(
    "update:install",
    async (
      event,
      signedUrl: unknown,
      rawVersion: unknown,
    ): Promise<InstallUpdateResult> => {
      if (!isApproved(win) || !trusted(win, event)) {
        return { error: "Acceso bloqueado." };
      }
      if (typeof signedUrl !== "string" || signedUrl.length > 4096) {
        return { error: "Enlace de actualización no válido." };
      }
      const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
      if (
        typeof supabaseUrl !== "string" ||
        !isAllowedSupabaseReleaseUrl(signedUrl, supabaseUrl)
      ) {
        return { error: "Origen de actualización no permitido." };
      }

      const cleanVer =
        typeof rawVersion === "string" && parseSemver(rawVersion)
          ? cleanVersionString(rawVersion).replace(/[^0-9A-Za-z._-]/g, "")
          : "latest";

      abortActive();
      const controller = new AbortController();
      activeDownload = controller;

      const baseName = `Hiro-Music-Update-${cleanVer}-${Date.now()}`;
      const tempDir = app.getPath("temp");
      const partPath = join(tempDir, `${baseName}.exe.part`);
      const finalPath = join(tempDir, `${baseName}.exe`);
      activePartPath = partPath;

      try {
        emitProgress({ percent: 0, downloadedBytes: 0, totalBytes: 0 });
        const response = await net.fetch(signedUrl, {
          signal: controller.signal,
          redirect: "follow",
        });

        if (!response.ok || !response.body) {
          cleanupPart(partPath);
          return {
            error: `No se pudo descargar el instalador (HTTP ${response.status}).`,
          };
        }

        const totalHeader = Number(response.headers.get("content-length") ?? 0);
        const totalBytes =
          Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : 0;

        await new Promise<void>((resolve, reject) => {
          const out = createWriteStream(partPath);
          const reader = response.body!.getReader();
          let downloadedBytes = 0;
          let lastPct = 0;
          let lastSentAt = 0;

          const fail = (err: unknown) => {
            void reader.cancel().catch(() => {});
            out.destroy();
            reject(err);
          };

          out.on("error", fail);

          const pump = (): void => {
            reader
              .read()
              .then(({ done, value }) => {
                if (controller.signal.aborted) {
                  fail(new Error("Descarga cancelada."));
                  return;
                }
                if (done) {
                  out.end(() => resolve());
                  return;
                }
                downloadedBytes += value.byteLength;
                const now = Date.now();
                const pct =
                  totalBytes > 0
                    ? Math.min(
                        99,
                        Math.floor((downloadedBytes * 100) / totalBytes),
                      )
                    : -1;
                if (
                  (pct >= 0 && pct >= lastPct + 1) ||
                  now - lastSentAt >= 120
                ) {
                  if (pct >= 0) lastPct = pct;
                  lastSentAt = now;
                  emitProgress({
                    percent: pct >= 0 ? pct : 0,
                    downloadedBytes,
                    totalBytes,
                  });
                }
                if (!out.write(Buffer.from(value))) {
                  out.once("drain", pump);
                } else {
                  pump();
                }
              })
              .catch(fail);
          };

          pump();
        });

        controller.signal.throwIfAborted();
        if (!isApproved(win)) {
          cleanupPart(partPath);
          return { error: "Acceso bloqueado." };
        }

        const info = await stat(partPath);
        if (!info.isFile() || info.size < 64 * 1024) {
          cleanupPart(partPath);
          return { error: "El archivo descargado está incompleto o dañado." };
        }

        // Verificar cabecera ejecutable Windows PE ("MZ")
        const fh = await open(partPath, "r");
        const magic = Buffer.alloc(2);
        try {
          await fh.read(magic, 0, 2, 0);
        } finally {
          await fh.close();
        }
        if (magic[0] !== 0x4d || magic[1] !== 0x5a) {
          cleanupPart(partPath);
          return { error: "El archivo descargado no es un instalador válido." };
        }

        await rm(finalPath, { force: true }).catch(() => {});
        await rename(partPath, finalPath);
        activePartPath = null;

        emitProgress({
          percent: 100,
          downloadedBytes: info.size,
          totalBytes: info.size,
        });

        const openError = await shell.openPath(finalPath);
        if (openError) {
          void rm(finalPath, { force: true }).catch(() => {});
          return { error: "No se pudo ejecutar el instalador descargado." };
        }

        setTimeout(() => {
          app.quit();
        }, 250);

        return { status: "installing" };
      } catch {
        cleanupPart(partPath);
        if (controller.signal.aborted) {
          return { error: "Actualización cancelada." };
        }
        return {
          error:
            "No se pudo descargar la actualización. Comprueba tu conexión.",
        };
      } finally {
        if (activeDownload === controller) {
          activeDownload = null;
          activePartPath = null;
        }
      }
    },
  );

  onLock(win, abortActive);
  win.once("closed", () => {
    abortActive();
    ipcMain.removeHandler("update:version");
    ipcMain.removeHandler("update:install");
    ipcMain.removeAllListeners("update:cancel");
  });
}
