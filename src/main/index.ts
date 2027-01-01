import { existsSync, renameSync } from "node:fs";
import { app, BrowserWindow, nativeImage } from "electron";
import { join } from "node:path";
import { isApproved, trusted, registerAccess } from "./access";
import { registerTray } from "./tray";
import { Store } from "./store";
import { registerPlaylists } from "./playlists";
import { registerSearch } from "./search";
import { registerAudio } from "./audio";
import { registerRecognition } from "./recognition";
import { registerLyrics } from "./music";
import { registerUpdater } from "./updater";
import { clipboard, ipcMain, protocol } from "electron";
if (app.isPackaged) {
  app.setAppUserModelId("personal.hiromusic.player");
  if (!app.commandLine.hasSwitch("user-data-dir")) {
    app.setPath(
      "userData",
      join(app.getPath("appData"), "reproductor-musica-personal"),
    );
  }
}
protocol.registerSchemesAsPrivileged([
  {
    scheme: "hiromusic",
    privileges: {
      standard: true,
      secure: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

let pendingLink = "";
function receiveLink(args: string[]) {
  const link = args.find((arg) =>
    /^hiromusic:\/\/playlist\/[a-z0-9_-]{4,128}\/?$/i.test(arg),
  );
  if (!link) return;
  pendingLink = link;
  const win = BrowserWindow.getAllWindows()[0];
  if (win && !win.isDestroyed()) win.webContents.send("playlist:link", link);
}
async function openWindow() {
  if (app.isPackaged) app.setAsDefaultProtocolClient("hiromusic");
  else if (
    process.defaultApp &&
    process.env.ELECTRON_RENDERER_URL &&
    process.argv[1]
  )
    app.setAsDefaultProtocolClient("hiromusic", process.execPath, [
      app.getAppPath(),
    ]);
  receiveLink(process.argv);
  app.setName("Hiro Music");
  const logo = nativeImage
    .createFromPath(
      join(
        app.isPackaged ? process.resourcesPath : app.getAppPath(),
        app.isPackaged ? "assets" : "src/assets",
        "hiro-logo-simple.jpeg",
      ),
    )
    .resize({ width: 256 });
  const win = new BrowserWindow({
    width: 1320,
    height: 820,
    minWidth: 540,
    minHeight: 500,
    title: "Hiro Music",
    icon: logo,
    backgroundColor: "#0B0A10",
    show: false,
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      autoplayPolicy: "no-user-gesture-required",
    },
  });
  win.removeMenu();
  registerAccess(win);
  registerUpdater(win);
  ipcMain.handle("playlist:pending", (event) => {
    if (
      event.sender !== win.webContents ||
      event.senderFrame !== win.webContents.mainFrame
    )
      return "";
    const link = pendingLink;
    pendingLink = "";
    return link;
  });
  ipcMain.handle("playlist:copy", (event, code: unknown) => {
    if (
      !isApproved(win) ||
      !trusted(win, event) ||
      typeof code !== "string" ||
      !/^[-a-z0-9_]{4,128}$/i.test(code)
    )
      throw Error("Código inválido");
    clipboard.writeText("hiromusic://playlist/" + code);
  });
  win.once("closed", () => ipcMain.removeHandler("playlist:copy"));
  win.once("closed", () => ipcMain.removeHandler("playlist:pending"));
  registerTray(win, logo);
  const root = app.getPath("userData");
  const database = join(root, "hiro-music.sqlite");
  const legacy = join(root, "sonora.sqlite");
  if (!existsSync(database) && existsSync(legacy)) renameSync(legacy, database);
  const store = new Store(database);
  registerSearch(win, store);
  registerLyrics(win);
  registerRecognition(win);
  win.once("closed", () => store.close());
  await registerAudio(win, store);
  registerPlaylists(win, store);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.once("ready-to-show", () => win.show());
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (!app.isPackaged && devUrl) await win.loadURL(devUrl);
  else await win.loadFile(join(__dirname, "../renderer/index.html"));
}

app.on("window-all-closed", () => app.quit());
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", (_event, args) => {
    receiveLink(args);
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  app
    .whenReady()
    .then(openWindow)
    .catch((error) => {
      console.error(error);
      app.exit(1);
    });
}
