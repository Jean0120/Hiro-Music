import { signIn } from "./account-fixture.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { _electron as electron } from "playwright-core";

test(
  "La ventana muestra React, responde y se cierra limpiamente",
  { timeout: 30000 },
  async () => {
    const app = await electron.launch({
      args: [
        ".",
        "--user-data-dir=" +
          globalThis.process.cwd() +
          "/.tools/test-window-" +
          Date.now(),
      ],
      timeout: 12000,
    });
    const errors = [];
    app.context().on("weberror", (error) => errors.push(error.error().message));
    try {
      const page = await app.firstWindow({ timeout: 8000 });
      page.setDefaultTimeout(8000);
      await signIn(app, page);
      await page
        .getByRole("heading", { name: "Hiro Music", exact: true })
        .waitFor();
      await page.evaluate(() => globalThis.document.fonts.ready);
      assert.equal(await page.title(), "Hiro Music");
      await page.evaluate(async () => {
        const icon = new globalThis.Image();
        icon.src = globalThis.document.querySelector('link[rel="icon"]').href;
        await Promise.all(
          [
            icon,
            ...globalThis.document.querySelectorAll(".brand-logo,.full-logo"),
          ].map((image) => image.decode()),
        );
      });
      const layout = await page.evaluate(() => {
        const doc = globalThis.document;
        const style = globalThis.getComputedStyle(doc.documentElement);
        const panels = Array.from(doc.querySelectorAll(".desktop > .panel"));
        return {
          palette: [
            "bg-base",
            "bg-surface",
            "accent-primary",
            "accent-soft",
            "text-primary",
          ].map((key) =>
            style
              .getPropertyValue("--" + key)
              .trim()
              .toUpperCase()
              .replace(/^#FFF$/, "#FFFFFF"),
          ),
          fonts: [
            globalThis.getComputedStyle(doc.body).fontFamily,
            globalThis.getComputedStyle(doc.querySelector("h1")).fontFamily,
          ],
          columns: panels.map((panel) => panel.getBoundingClientRect().x),
          gaps: panels
            .slice(1)
            .map(
              (panel, i) =>
                panel.getBoundingClientRect().left -
                panels[i].getBoundingClientRect().right,
            ),
        };
      });
      assert.deepEqual(layout.palette, [
        "#0B0A10",
        "#1A1625",
        "#9D4EDD",
        "#C77DFF",
        "#FFFFFF",
      ]);
      assert.match(layout.fonts[0], /Inter/);
      assert.match(layout.fonts[1], /Plus Jakarta Sans/);
      assert.equal(layout.columns.length, 3);
      assert.deepEqual(layout.gaps, [8, 8]);
      const win = await app.browserWindow(page);
      await win.evaluate((w) => {
        if (!w.isVisible())
          return new Promise((resolve) => {
            w.once("show", () => resolve());
            globalThis.setTimeout(() => resolve(), 5000);
          });
      });
      assert.ok(await win.evaluate((w) => w.isVisible()));
      assert.equal(
        await page.evaluate(() => typeof globalThis.require),
        "undefined",
      );
      await page.getByRole("button", { name: "Usuario" }).click();
      await page.getByRole("button", { name: "Ver detalles" }).click();
      assert.match(
        await page.locator("#versions").innerText(),
        /Electron \d+\.\d+.*Chromium \d+\./,
      );
      await page.getByRole("button", { name: "Ocultar detalles" }).click();
      await page.getByRole("button", { name: "Usuario" }).click();
      assert.equal(await page.locator("#versions").count(), 0);
      const click = (name) => page.getByRole("button", { name }).click();
      const search = page.getByRole("textbox", { name: "Buscar en YouTube" });
      await search.fill("senda bellakona");
      await search.press("Enter");
      await page.locator("section div").first().waitFor({ timeout: 30000 });
      assert.match(await page.locator("section").innerText(), /\d+:\d\d/);
      assert.doesNotMatch(
        await page.locator("section").innerText(),
        /video oficial|official video|visualizer|remix|lyrics|letra/i,
      );
      const songs = page.getByRole("button", {
        name: "Canciones",
        exact: true,
      });
      assert.equal(await songs.getAttribute("aria-pressed"), "true");
      await click("Todo / Videos");
      await page
        .getByText(/· Video|Video oficial/i)
        .first()
        .waitFor({ timeout: 30000 });
      assert.equal(await search.inputValue(), "senda bellakona");
      await songs.click();
      await page.locator("section div").first().waitFor({ timeout: 30000 });
      assert.doesNotMatch(
        await page.locator("section").innerText(),
        /· Video|Video oficial/i,
      );
      assert.ok(
        "error" in
          (await page.evaluate(() =>
            globalThis.runtime.search("test", "invalid"),
          )),
      );
      await click("Borrar búsqueda");
      const volume = page.getByRole("slider", { name: "Volumen" });
      await volume.press("End");
      await click("Silenciar");
      assert.equal(await volume.inputValue(), "0");
      await click("Activar sonido");
      assert.equal(await volume.inputValue(), "100");
      await win.evaluate((w) => w.setSize(540, 500));
      await page.waitForFunction(() => globalThis.innerWidth <= 540);
      const footer = page.locator("footer");
      const before = await footer.boundingBox();
      assert.deepEqual(await footer.boundingBox(), before);
      await click("Ecualizador");
      await page.getByRole("switch", { name: "Activar ecualizador" }).check();
      const preset = page.getByRole("combobox", { name: "Preajuste" });
      await preset.selectOption("Bass Boost");
      const band = page.getByRole("slider", { name: "60 Hz" });
      assert.equal(await band.inputValue(), "8");
      await band.press("ArrowUp");
      assert.equal(await preset.inputValue(), "Personalizado");
      await click("Restablecer");
      assert.equal(await band.inputValue(), "0");
      await page.getByRole("button", { name: "Cerrar", exact: true }).click();
      await click("Abrir biblioteca");
      await page.locator(".import-link").click();
      const link = page.getByRole("textbox", { name: "Enlace de playlist" });
      await link.fill(
        "https://open.spotify.com/playlist/1234567890123456789012",
      );
      assert.equal(
        await page
          .getByRole("textbox", { name: /Client ID|Client Secret/ })
          .count(),
        0,
      );
      await click("Reproduciendo ahora");
      await page.locator(".now-pane").waitFor();
      await page
        .getByRole("button", { name: "Cerrar panel", exact: true })
        .click();
      assert.equal(
        await page.evaluate(
          () => globalThis.document.documentElement.scrollWidth,
        ),
        await page.evaluate(() => globalThis.innerWidth),
      );
      assert.ok(
        "error" in
          (await page.evaluate(() =>
            globalThis.runtime.download("../invalid"),
          )),
      );
      const child = app.process();
      await page.evaluate(() => globalThis.runtime.traySettings(true));
      await win.evaluate((w) => w.close());
      assert.equal(await win.evaluate((w) => w.isVisible()), false);
      await win.evaluate((w) => w.show());
      await page.evaluate(() => globalThis.runtime.traySettings(false));
      const closed = app.waitForEvent("close", { timeout: 5000 });
      await win.evaluate((w) => w.close());
      await closed;
      assert.equal(child.exitCode, 0);
      assert.deepEqual(errors, []);
    } finally {
      await app.close();
    }
  },
);
