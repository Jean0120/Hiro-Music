import {
  ipcMain,
  type BrowserWindow,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from "electron";
const locks = new WeakMap<BrowserWindow, Set<() => void>>();
export function onLock(win: BrowserWindow, callback: () => void) {
  locks.get(win)?.add(callback);
}
const approved = new WeakMap<BrowserWindow, string>();
export const isApproved = (win: BrowserWindow) => approved.has(win);
export function trusted(
  win: BrowserWindow,
  e: IpcMainEvent | IpcMainInvokeEvent,
) {
  return (
    e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame
  );
}
class AccessDeniedError extends Error {}

export function registerAccess(win: BrowserWindow) {
  locks.set(win, new Set());
  let generation = 0;
  const lock = () => {
    generation++;
    approved.delete(win);
    locks.get(win)?.forEach((callback) => callback());
  };
  win.webContents.on("did-start-navigation", (_event, _url, inPlace, main) => {
    if (main && !inPlace) lock();
  });
  ipcMain.handle("account:lock", (event) => {
    if (trusted(win, event)) lock();
  });
  ipcMain.handle(
    "account:verify",
    async (event, token: unknown, id: unknown) => {
      if (
        !trusted(win, event) ||
        typeof token !== "string" ||
        token.length > 8192 ||
        typeof id !== "string" ||
        !/^[-a-f0-9]{36}$/i.test(id)
      )
        return false;
      const revision = ++generation;
      const wasApprovedForSameUser = approved.get(win) === id;
      const headers = {
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
        Authorization: "Bearer " + token,
      };
      const base = import.meta.env.VITE_SUPABASE_URL;
      const get = async (path: string) => {
        const result = await fetch(base + path, {
          headers,
          redirect: "error",
          signal: AbortSignal.timeout(10000),
        });
        if (
          result.status === 401 ||
          result.status === 403 ||
          result.status === 404
        ) {
          throw new AccessDeniedError();
        }
        if (!result.ok) throw Error("Transient status " + result.status);
        return result.json();
      };
      try {
        const user = await get("/auth/v1/user");
        if (user.id !== id) throw new AccessDeniedError();
        const rows = await get(
          "/rest/v1/profiles?select=id,status&id=eq." + id,
        );
        if (revision !== generation) return false;
        if (
          rows.length !== 1 ||
          rows[0].id !== id ||
          rows[0].status !== "approved"
        )
          throw new AccessDeniedError();
        approved.set(win, id);
        return true;
      } catch (err) {
        if (!(err instanceof AccessDeniedError) && wasApprovedForSameUser) {
          return revision === generation;
        }
        if (revision === generation) lock();
        return false;
      }
    },
  );
  win.once("closed", () => {
    lock();
    ipcMain.removeHandler("account:verify");
    ipcMain.removeHandler("account:lock");
  });
}
