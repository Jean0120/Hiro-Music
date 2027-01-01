import { signIn } from "./account-fixture.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import ffmpeg from "ffmpeg-static";
import { _electron as electron } from "playwright-core";

test(
  "Precarga a 25 s y transición sin esperar otra carga",
  { timeout: 30000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), "hiro-preload-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const id of ["abcdefghijk", "abcdefghijl"]) {
      const folder = join(root, "downloads", id);
      mkdirSync(folder, { recursive: true });
      writeFileSync(
        join(folder, "track.json"),
        JSON.stringify({ id, title: id, channel: "Prueba", duration: 30 }),
      );
      execFileSync(ffmpeg, [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=44100:cl=mono",
        "-t",
        "30",
        join(folder, "audio.mp3"),
      ]);
    }
    const app = await electron.launch({
      args: [".", "--user-data-dir=" + root],
    });
    try {
      const page = await app.firstWindow();
      await signIn(app, page);
      const third = "abcdefghijm";
      const radioFolder = join(root, "downloads", third);
      mkdirSync(radioFolder);
      copyFileSync(
        join(root, "downloads", "abcdefghijk", "audio.mp3"),
        join(radioFolder, "audio.mp3"),
      );
      await app.evaluate(({ ipcMain }, third) => {
        ipcMain.removeHandler("music:lyrics");
        ipcMain.handle("music:lyrics", (_event, track) =>
          track.id === "abcdefghijk"
            ? {
                lines: [
                  { startTime: 500, endTime: 12000, text: "Uno" },
                  { startTime: 12000, endTime: 20000, text: "Dos" },
                ],
              }
            : { lines: [], plain: "Texto plano" },
        );
        ipcMain.removeHandler("music:radio");
        ipcMain.handle("music:radio", (_event, track) => [
          track,
          { ...track, id: third, title: third },
        ]);
      }, third);
      page.setDefaultTimeout(6000);
      await page.context().setOffline(true);
      await page.evaluate(() => {
        const session = globalThis.navigator.mediaSession;
        const register = session.setActionHandler.bind(session);
        globalThis.mediaActions = new Map();
        session.setActionHandler = (action, handler) => {
          register(action, handler);
          globalThis.mediaActions.set(action, handler);
        };
      });
      await page.getByRole("button", { name: /Descargas.*canciones/ }).click();
      await page.locator("section button").first().click();
      await page.waitForFunction(
        () => globalThis.document.querySelector("audio").currentTime > 0.2,
      );
      const seek = (seconds) =>
        page.evaluate((seconds) => {
          globalThis.document.querySelector("audio").currentTime = seconds;
        }, seconds);
      const ready = () =>
        page.waitForFunction(
          () =>
            globalThis.document.querySelectorAll("audio")[1].readyState >= 3,
        );
      await seek(6);
      await ready();
      assert.equal(
        await page.evaluate(
          () => globalThis.document.querySelectorAll("audio")[1].paused,
        ),
        true,
      );
      await seek(1);
      await page.waitForFunction(
        () => !globalThis.document.querySelectorAll("audio")[1].src,
      );
      await seek(28);
      await ready();
      await page.evaluate(() => {
        const [first, second] = globalThis.document.querySelectorAll("audio");
        globalThis.transitions = [];
        first.addEventListener("ended", () =>
          globalThis.transitions.push("ended"),
        );
        second.addEventListener("waiting", () =>
          globalThis.transitions.push("waiting"),
        );
        second.addEventListener("playing", () =>
          globalThis.transitions.push("playing"),
        );
      });
      await page.waitForFunction(
        () =>
          globalThis.document.querySelectorAll("audio")[1].currentTime > 0.1,
      );
      assert.deepEqual(await page.evaluate(() => globalThis.transitions), [
        "ended",
        "playing",
      ]);
      const action = (key) =>
        page.evaluate(
          (key) => globalThis.mediaActions.get(key)({ action: key }),
          key,
        );
      const state = (title, playing) =>
        page.waitForFunction(
          ([title, playing]) => {
            const session = globalThis.navigator.mediaSession;
            return (
              session.metadata?.title === title &&
              session.metadata.artist === "Prueba" &&
              session.playbackState === (playing ? "playing" : "paused") &&
              Array.from(globalThis.document.querySelectorAll("audio")).some(
                (a) => a.src.endsWith(title) && a.paused !== playing,
              )
            );
          },
          [title, playing],
        );
      const [first, second] = await page
        .locator("section button span.grow")
        .allTextContents()
        .then((rows) => rows.map((row) => row.slice(0, 11)));
      await state(second, true);
      assert.equal(
        await page.evaluate(
          () => globalThis.document.querySelector("audio").src,
        ),
        "",
      );
      await page.evaluate(() =>
        globalThis.mediaActions.get("seekto")({
          action: "seekto",
          seekTime: 12,
        }),
      );
      await page.waitForFunction(
        () =>
          globalThis.document.querySelectorAll("audio")[1].currentTime >= 12,
      );
      await action("pause");
      await state(second, false);
      await action("pause");
      await action("play");
      await state(second, true);
      await action("play");
      await action("previoustrack");
      await state(first, true);
      await action("nexttrack");
      await state(second, true);
      await page.getByRole("heading", { name: "Tu biblioteca" }).click();
      await page.keyboard.down("Space");
      await state(second, false);
      await page.keyboard.down("Space");
      await page.keyboard.up("Space");
      await state(second, false);
      await page.keyboard.press("Space");
      await state(second, true);
      await page.keyboard.press("Control+k");
      const search = page.getByRole("textbox", { name: "Buscar en YouTube" });
      assert.equal(
        await search.evaluate((el) => el === el.ownerDocument.activeElement),
        true,
      );
      await page.keyboard.type("dos palabras");
      assert.equal(await search.inputValue(), "dos palabras");
      await state(second, true);
      await page.getByRole("button", { name: "Nueva playlist" }).click();
      const name = page.getByRole("textbox", { name: "Nombre de playlist" });
      await name.focus();
      await page.keyboard.type("Mi lista");
      assert.equal(await name.inputValue(), "Mi lista");
      await state(second, true);
      await page.getByRole("button", { name: "Silenciar" }).focus();
      await page.keyboard.press("Space");
      await page.getByRole("button", { name: "Activar sonido" }).waitFor();
      await state(second, true);
      await page.getByRole("slider", { name: "Volumen" }).focus();
      await page.keyboard.press("Space");
      await state(second, true);
      const click = (name) =>
        page.getByRole("button", { name, exact: true }).click();
      const end = () =>
        page.evaluate(() => {
          const player = Array.from(
            globalThis.document.querySelectorAll("audio"),
          ).find((a) => !a.paused);
          player.currentTime = player.duration - 0.2;
        });
      const replay = async (title) => {
        await end();
        await page.waitForFunction(
          (title) =>
            Array.from(globalThis.document.querySelectorAll("audio")).some(
              (a) =>
                a.src.endsWith(title) &&
                !a.paused &&
                a.currentTime > 0 &&
                a.currentTime < 2,
            ),
          title,
        );
      };
      await click("Letra");
      await page.locator(".plain-lyrics, .lyric-line").first().waitFor();
      const timed = first === "abcdefghijk" ? first : second;
      if (timed === second) {
        await action("previoustrack");
        await state(first, true);
      }
      await page
        .locator(".plain-lyrics")
        .filter({ hasText: "Texto plano" })
        .waitFor();
      if (timed === second) await action("nexttrack");
      if (timed === first) await action("previoustrack");
      await state(timed, true);
      await page.getByRole("button", { name: "Pausar", exact: true }).waitFor();
      await action("pause");
      await state(timed, false);
      await page.locator(".lyric-line").last().click();
      await page
        .locator('.lyric-line[aria-current="true"]')
        .filter({ hasText: "Dos" })
        .waitFor();
      assert.equal(
        await page.evaluate(
          () =>
            Array.from(globalThis.document.querySelectorAll("audio")).find(
              (a) =>
                a.src.endsWith(
                  globalThis.navigator.mediaSession.metadata.title,
                ),
            ).currentTime,
        ),
        12,
      );
      await action("play");
      await state(timed, true);
      if (timed === first) await action("nexttrack");
      await state(second, true);
      await click("Cola");
      const titles = () =>
        page
          .locator(".now-scroll .library-row > span:last-child")
          .allTextContents();
      const order = await titles();
      await click("Aleatorio");
      assert.deepEqual(await titles(), order.toReversed());
      await click("Aleatorio");
      assert.deepEqual(await titles(), order);
      await click("Repetir: desactivado");
      await end();
      await state(first, true);
      await click("Repetir: playlist");
      await replay(first);
      await end();
      await state(second, true);
      await click("Repetir: desactivado");
      await click("Repetir: playlist");
      await click("Repetir: una vez");
      await replay(second);
      await replay(second);
      await click("Repetir: infinito");
      await click("Autoplay / Radio");
      await end();
      await page.waitForFunction(() =>
        Array.from(globalThis.document.querySelectorAll("audio")).some(
          (a) => a.ended,
        ),
      );
      await state(second, false);
      await click("Autoplay / Radio");
      await action("play");
      await state(second, true);
      await end();
      await state(third, true);
      // Una respuesta antigua puede llegar después de seleccionar otra canción.
      await app.evaluate(({ ipcMain }, first) => {
        ipcMain.removeHandler("audio:play");
        ipcMain.handle("audio:play", async (_event, id) => {
          if (id === first)
            await new Promise((resolve) => globalThis.setTimeout(resolve, 700));
          return { sources: ["hiromusic://audio/" + id] };
        });
      }, first);
      await page.getByRole("button", { name: /Descargas.*canciones/ }).click();
      const rows = page.locator(".track-button");
      await rows.first().click();
      await page.locator(".play-button[aria-busy=true] .spin").waitFor();
      await rows.first().click();
      await page.locator(".play-button[aria-busy=true] .spin").waitFor();
      await rows.nth(1).click();
      await state(second, true);
      await page.waitForTimeout(800);
      await state(second, true);
      assert.equal(
        await page.evaluate(
          () =>
            Array.from(globalThis.document.querySelectorAll("audio")).filter(
              (a) => !a.paused,
            ).length,
        ),
        1,
      );
      await page.getByRole("button", { name: "Pausar", exact: true }).waitFor();
      await rows.first().click();
      await page.locator(".play-button[aria-busy=true] .spin").waitFor();
      await rows.first().click();
      await state(first, true);
      await page.locator(".brand").click();
      await page.getByText("Escuchado recientemente").waitFor();
      await page.reload();
      await page.getByText("Escuchado recientemente").waitFor();
    } finally {
      await app.close();
    }
  },
);
