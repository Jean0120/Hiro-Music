import { existsSync, renameSync } from "node:fs";
import { app, BrowserWindow, nativeImage } from "electron";
import { join } from "node:path";
import { Store } from "./store";
import { registerPlaylists } from "./playlists";
import { registerSearch } from "./search";
import { registerAudio } from "./audio";
import { registerRecognition } from "./recognition";
import { registerLyrics } from "./music";
import { protocol } from "electron";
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
    privileges: { standard: true, secure: true, stream: true },
  },
]);

async function openWindow() {
  app.setName("Hiro Music");
  const win = new BrowserWindow({
    width: 1320,
    height: 820,
    minWidth: 540,
    minHeight: 500,
    title: "Hiro Music",
    icon: nativeImage
      .createFromPath(
        join(
          app.isPackaged ? process.resourcesPath : app.getAppPath(),
          app.isPackaged ? "assets" : "src/assets",
          "hiro-logo-simple.jpeg",
        ),
      )
      .resize({ width: 256 }),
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
app
  .whenReady()
  .then(openWindow)
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
