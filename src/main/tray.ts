import { onLock } from "./access";
import { app, BrowserWindow, ipcMain, Menu, nativeImage, Tray } from "electron";
import { join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";

export type Action = "toggle" | "next" | "previous";
type State = { title: string; artist: string; playing: boolean };
function icon(action: Action, playing: boolean) {
  const pixels = Buffer.alloc(24 * 24 * 4);
  for (let y = 4; y < 20; y++)
    for (let x = 4; x < 20; x++) {
      const col = action === "previous" ? 23 - x : x;
      const shape =
        action === "toggle" && playing
          ? x < 10 || x >= 14
          : (action !== "toggle" && col >= 17) ||
            (col < 17 && Math.abs(y - 11.5) < (17 - col) * 0.65);
      if (shape) pixels.writeUInt32LE(0xffffffff, (y * 24 + x) * 4);
    }
  return nativeImage.createFromBitmap(pixels, { width: 24, height: 24 });
}

export function registerTray(win: BrowserWindow, logo: Electron.NativeImage) {
  const tray = new Tray(
    logo.resize({ width: 32, height: 32, quality: "best" }),
  );
  const settings = join(app.getPath("userData"), "tray.json");
  let minimize = true;
  try {
    minimize = JSON.parse(readFileSync(settings, "utf8")).minimize !== false;
  } catch {
    /* Preferencia inicial */
  }
  let quitting = false;
  let state: State = { title: "", artist: "", playing: false };
  const trusted = (
    event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent,
  ) =>
    event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame;
  const send = (action: Action) => win.webContents.send("tray:action", action);
  const toggle = () => {
    if (win.isVisible() && !win.isMinimized()) win.hide();
    else {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  };
  function update() {
    const label = state.title
      ? state.title + " - " + state.artist
      : "Sin canción seleccionada";
    const playing = state.playing ? "Pausar" : "Reproducir";
    const controls: [Action, string][] = [
      ["previous", "Canción anterior"],
      ["toggle", playing],
      ["next", "Siguiente canción"],
    ];
    const buttons = controls.map(([action, tooltip]) => ({
      label: tooltip,
      tooltip,
      click: () => send(action),
      enabled: !!state.title,
    }));
    tray.setToolTip(
      state.playing ? ("Hiro Music — " + label).slice(0, 127) : "Hiro Music",
    );
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label, enabled: false },
        { type: "separator" },
        buttons[1],
        buttons[2],
        buttons[0],
        { type: "separator" },
        {
          label:
            win.isVisible() && !win.isMinimized()
              ? "Ocultar Hiro Music"
              : "Mostrar Hiro Music",
          click: toggle,
        },
        { label: "Salir de Hiro Music", click: () => app.quit() },
      ]),
    );
    if (process.platform === "win32" && win.isVisible() && state.title)
      win.setThumbarButtons(
        buttons.map((button, i) => ({
          ...button,
          icon: icon(controls[i][0], state.playing),
          flags: [],
        })),
      );
  }
  onLock(win, () => {
    if (win.isDestroyed()) return;
    state = { title: "", artist: "", playing: false };
    update();
  });
  const quit = () => {
    quitting = true;
  };
  app.on("before-quit", quit);
  win.on("close", (event) => {
    if (minimize && !quitting) {
      event.preventDefault();
      win.hide();
    }
  });
  win.on("show", update);
  win.on("hide", update);
  win.on("minimize", update);
  win.on("restore", update);
  tray.on("click", toggle);
  ipcMain.handle("tray:settings", (event, value?: boolean) => {
    if (!trusted(event)) return;
    if (typeof value === "boolean") {
      writeFileSync(settings, JSON.stringify({ minimize: value }));
      minimize = value;
    }
    return minimize;
  });
  ipcMain.on(
    "tray:state",
    (event, title: unknown, artist: unknown, playing: unknown) => {
      if (
        !trusted(event) ||
        typeof title !== "string" ||
        typeof artist !== "string" ||
        typeof playing !== "boolean"
      )
        return;
      state = {
        title: title.slice(0, 180),
        artist: artist.slice(0, 120),
        playing,
      };
      update();
    },
  );
  win.once("closed", () => {
    app.off("before-quit", quit);
    ipcMain.removeHandler("tray:settings");
    ipcMain.removeAllListeners("tray:state");
    tray.destroy();
  });
  update();
}
