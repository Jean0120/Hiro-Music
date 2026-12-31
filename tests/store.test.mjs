import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/main/store.ts";

test("Desempata dos IDs del mismo catálogo y respeta versiones distintas y elecciones guardadas", (t) => {
  const db = new Store(":memory:");
  t.after(() => db.close());
  const song = {
    id: null,
    title: "Luz",
    channel: "Sol, Luna",
    durationMs: 179000,
  };
  const catalog = {
    id: "abcdefghijk",
    title: "Luz",
    channel: "Sol",
    duration: 180,
    category: "song",
    matchScore: 99,
  };
  const art = {
    id: "abcdefghijl",
    title: "Luz",
    channel: "Sol - Topic",
    duration: 180,
    description: "Provided to YouTube by Sello",
    matchScore: 99,
  };
  db.resolve(song, [art, catalog]);
  assert.equal(db.match(song).selected.id, catalog.id);
  for (const change of [
    { title: "Luz acústica" },
    { channel: "Luna" },
    { category: "song" },
    { description: undefined },
  ]) {
    db.resolve(song, [catalog, { ...art, ...change }]);
    assert.equal(db.match(song).selected, undefined);
  }
  db.resolve(song, [catalog, art]);
  db.choose(song, art.id);
  db.resolve(song, [catalog, art]);
  assert.equal(db.match(song).selected.id, art.id);
});

test("Empate, elección manual y reutilización en otra playlist tras reiniciar", (t) => {
  const root = mkdtempSync(join(tmpdir(), "hiro-"));
  const path = join(root, "test.sqlite");
  let db = new Store(path);
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  const song = { id: null, title: "Luz", channel: "Sol", durationMs: 180000 };
  const a = {
    id: "abcdefghijk",
    title: "Luz",
    channel: "Sol - Topic",
    duration: 180,
  };
  const b = { ...a, id: "abcdefghijl" };
  db.resolve(song, []);
  assert.equal(db.match(song).selected, undefined);
  db.resolve(song, [a]);
  assert.equal(db.match(song).selected.id, a.id);
  db.resolve(song, [a, b]);
  assert.equal(db.match(song).selected, undefined);
  assert.throws(() => db.choose(song, "abcdefghijm"));
  db.choose(song, b.id);
  db.prefer(a);
  db.close();
  db = new Store(path);
  const same = { ...song, title: "LÚZ!", channel: "SOL" };
  db.save("Otra", "spotify", "link", [same]);
  db.resolve(same, [a, b]);
  assert.equal(db.library().playlists[0].entries[0].match.selected.id, b.id);
  assert.equal(db.order([a, b])[0].id, b.id);
  db.resolve(same, [a]);
  assert.equal(db.match(song).selected.id, a.id);
  assert.equal(db.match(song).manual, false);
});

test("SQLite conserva el orden y recupera descargas interrumpidas", (t) => {
  const root = mkdtempSync(join(tmpdir(), "hiro-"));
  const path = join(root, "test.sqlite");
  let db = new Store(path);
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  const a = {
    id: "abcdefghijk",
    title: "Uno",
    channel: "Autor",
    duration: 100,
  };
  const b = { ...a, id: "abcdefghijl", title: "Dos" };
  const local = db.save("Local", "local", null, []);
  db.add(local, b);
  db.add(local, a);
  db.add(local, a);
  db.complete(a);
  db.status(b.id, "pending");
  db.save("Importada", "youtube", "url", [a, b, a]);
  const before = db.library();
  db.close();
  db = new Store(path);
  assert.deepEqual(db.library(), before);
  assert.deepEqual(
    before.playlists[0].entries.map((t) => t.id),
    [a.id, b.id, a.id],
  );
  assert.deepEqual(
    before.playlists[1].entries.map((t) => t.id),
    [b.id, a.id],
  );
  assert.deepEqual(
    before.downloads.map((row) => ({ ...row })),
    [a],
  );
  assert.throws(() =>
    db.save("Fallida", "youtube", "url", [a, { ...b, title: null }]),
  );
  assert.deepEqual(db.library(), before);
});

test("Editar, añadir sin duplicar y borrar una lista importada conserva las descargas", (t) => {
  const db = new Store(":memory:");
  t.after(() => db.close());
  const song = { id: null, title: "Luz", channel: "Sol", durationMs: 180000 };
  const track = {
    id: "abcdefghijk",
    title: "Luz",
    channel: "Sol",
    duration: 180,
  };
  const other = { ...track, id: "abcdefghijl", title: "Otro" };
  const id = db.save("Lista", "spotify", "link", [song]);
  db.resolve(song, [track]);
  db.complete(track);
  db.edit(id, "Renombrada", "portada");
  assert.equal(db.addMany(id, [track, other, other]), 1);
  const list = db.library().playlists[0];
  assert.equal(list.name, "Renombrada");
  assert.equal(list.cover, "portada");
  assert.deepEqual(
    list.entries.map((t) => t.id),
    [null, other.id],
  );
  db.remove(id);
  assert.equal(db.library().playlists.length, 0);
  assert.equal(db.downloads()[0].id, track.id);
});
