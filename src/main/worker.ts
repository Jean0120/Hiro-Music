import { app } from "electron";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { jsRuntime } from "./tools";

const root = app.isPackaged
  ? join(process.resourcesPath, "tools")
  : join(app.getAppPath(), ".tools");
const script = app.isPackaged
  ? join(root, "stream-worker.py")
  : join(app.getAppPath(), "scripts", "stream-worker.py");

export class StreamWorker {
  private child?: ChildProcessWithoutNullStreams;
  private busy = false;
  private unavailable = false;
  private start() {
    const child = spawn(
      app.isPackaged ? join(root, "python", "python.exe") : "python",
      ["-I", "-S", "-B", "-u", script, jsRuntime.replace(/^node:/, ""), root],
      { cwd: root, windowsHide: true, shell: false },
    );
    this.child = child;
    const clear = () => {
      if (this.child === child) this.child = undefined;
    };
    child.on("error", () => {
      this.unavailable = true;
      clear();
    });
    child.on("exit", clear);
    child.stdin.on("error", clear);
    child.stderr.resume();
    return child;
  }
  constructor() {
    this.start();
  }
  async resolve(id: string, signal: AbortSignal) {
    if (this.busy || this.unavailable) return "";
    signal.throwIfAborted();
    this.busy = true;
    const child = this.child ?? this.start();
    const lines = createInterface({ input: child.stdout });
    const stop = () => {
      this.stop();
      lines.close();
    };
    const timer = setTimeout(stop, 15000);
    signal.addEventListener("abort", stop, { once: true });
    try {
      child.stdin.write(id + "\n");
      for await (const line of lines) return line;
      return "";
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      lines.close();
      this.busy = false;
    }
  }
  stop() {
    this.child?.kill();
    this.child = undefined;
  }
}
