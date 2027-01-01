import test from "node:test";
import assert from "node:assert/strict";
import { _electron as electron } from "playwright-core";
import { signIn } from "./account-fixture.mjs";

async function launch(t) {
  const app = await electron.launch({
    args: [
      ".",
      "--user-data-dir=" +
        globalThis.process.cwd() +
        "/.tools/account-" +
        Date.now(),
    ],
  });
  t.after(() => app.close());
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  return { app, page };
}
for (const status of ["pending", "revoked"]) {
  test("Acceso bloqueado para " + status, async (t) => {
    const { app, page } = await launch(t);
    await signIn(app, page, { status });
    await page
      .getByText(
        status === "pending" ? "Aprobación pendiente" : "Acceso revocado",
        { exact: true },
      )
      .waitFor();
    assert.equal(await page.locator("audio").count(), 0);
    assert.ok(
      "error" in
        (await page.evaluate(() => globalThis.runtime.play("abcdefghijk"))),
    );
    await page.getByRole("button", { name: "Cerrar sesión" }).click();
    await page.getByLabel("Correo electrónico").waitFor();
  });
}
test("Migración idempotente, administración y publicación de playlists", async (t) => {
  const { app, page } = await launch(t);
  await page.getByLabel("Correo electrónico").waitFor();
  await page.evaluate(() =>
    globalThis.localStorage.setItem(
      "hiromusic:favorites",
      JSON.stringify([
        {
          id: "abcdefghijk",
          title: "Prueba",
          channel: "Artista",
          duration: 100,
        },
      ]),
    ),
  );
  const { lists, tracks } = await signIn(app, page, { role: "admin" });
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.getByRole("button", { name: /Tus Me Gusta.*1 canción/ }).waitFor();
  assert.equal(tracks.length, 1);
  await page.evaluate(() => globalThis.runtime.create("Lista local"));
  await page.reload();
  await page.getByRole("button", { name: /Tus Me Gusta.*1 canción/ }).waitFor();
  assert.equal(tracks.length, 1);
  await page
    .getByRole("button", { name: /Lista local/ })
    .first()
    .waitFor();
  await page.reload();
  await page
    .getByRole("button", { name: /Lista local/ })
    .first()
    .waitFor();
  assert.equal(lists.filter((l) => l.name === "Lista local").length, 1);
  await click("Administración");
  await click("Todos");
  await page.getByText("Tu cuenta").waitFor();
  assert.equal(await page.getByRole("button", { name: "Bloquear" }).count(), 0);
  await click("Nueva playlist");
  await page.getByLabel("Nombre de playlist").fill("Prueba de nube");
  await click("Crear");
  await page.getByRole("switch", { name: "Privada" }).click();
  await page.getByRole("switch", { name: "Pública" }).waitFor();
  assert.equal(lists.find((t) => t.name === "Prueba de nube").is_public, true);
  assert.equal(lists.find((t) => t.name === "Tus Me Gusta").is_public, false);
  await app.evaluate(({ clipboard }) => {
    clipboard.writeText = (text) => {
      globalThis.copied = text;
    };
  });
  await click("Compartir playlist");
  await page.getByText("Enlace copiado.").waitFor();
  assert.equal(
    await app.evaluate(() => globalThis.copied),
    "hiromusic://playlist/test-code",
  );
  lists.push({
    id: "outside",
    user_id: "other",
    name: "Compartida",
    is_public: true,
    share_code: "other-code",
  });
  tracks.push({
    playlist_id: "outside",
    youtube_id: "abcdefghijk",
    title: "Prueba",
    artist: "Artista",
    duration: 100,
    position: 0,
  });
  await page.getByLabel("Buscar en YouTube").fill("other-code");
  await page.getByLabel("Buscar en YouTube").press("Enter");
  await page.getByRole("heading", { name: "Compartida" }).waitFor();
  await click("Importar");
  await page.getByRole("button", { name: /Compartida.*1 pista/ }).waitFor();
});

test("Revocación en tiempo real desmonta el reproductor y bloquea IPC", async (t) => {
  const { app, page } = await launch(t);
  const fixture = await signIn(app, page);
  await page.locator("audio").first().waitFor({ state: "attached" });
  await fixture.revoke();
  await page.getByText("Acceso revocado", { exact: true }).waitFor();
  assert.equal(await page.locator("audio").count(), 0);
  assert.ok(
    "error" in
      (await page.evaluate(() => globalThis.runtime.play("abcdefghijk"))),
  );
});
