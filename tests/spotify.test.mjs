import test from "node:test";
import assert from "node:assert/strict";
const { AbortController, URL, Response } = globalThis;
import { playlistId, readPages, spotifyTracks } from "../src/main/spotify.ts";
const id = "6kkhpnVsU2eegDyOG24rHW";
const signal = new AbortController().signal;
test("Acepta enlaces públicos con parámetros y rechaza otros dominios", () => {
  assert.equal(
    playlistId(new URL("https://open.spotify.com/playlist/" + id + "?si=abc")),
    id,
  );
  assert.equal(
    playlistId(
      new URL("https://open.spotify.com/intl-es/playlist/" + id + "/"),
    ),
    id,
  );
  assert.equal(
    playlistId(new URL("https://open.spotify.com.example.org/playlist/" + id)),
    undefined,
  );
  assert.equal(
    playlistId(new URL("https://open.spotify.com/track/" + id)),
    undefined,
  );
});
test("Lee bloques de 100, conserva repeticiones y no avisa en modo principal", async () => {
  const offsets = [];
  const result = await readPages(async (offset, limit) => {
    offsets.push(offset);
    assert.equal(limit, 100);
    return {
      name: "Lista",
      offset,
      total: 207,
      items: Array.from({ length: Math.min(limit, 207 - offset) }, (_, i) => ({
        title: String((offset + i) % 100),
        artist: "Artista",
        durationMs: 182000,
      })),
    };
  }, signal);
  assert.deepEqual(offsets, [0, 100, 200]);
  assert.equal(result.entries.length, 207);
  assert.equal(result.entries[100].title, "0");
  assert.equal(result.entries[206].title, "6");
  assert.equal(result.limited, false);
});
test("Respaldo embed con aviso solo al llegar a 100 y error claro si está bloqueado", async (t) => {
  let size = 99;
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, "https://open.spotify.com/embed/playlist/" + id);
    if (!size) return new Response(null, { status: 403 });
    const entity = {
      uri: "spotify:playlist:" + id,
      title: "Lista",
      trackList: Array.from({ length: size }, (_, i) => ({
        title: "Pista " + i,
        subtitle: "Artista",
        duration: 181234,
      })),
    };
    return new Response(
      '<script id="__NEXT_DATA__">' +
        JSON.stringify({
          props: { pageProps: { state: { data: { entity } } } },
        }) +
        "</script>",
    );
  });
  const primary = async () => {
    throw new Error();
  };
  assert.equal((await spotifyTracks(id, signal, primary)).limited, false);
  size = 100;
  const list = await spotifyTracks(id, signal, primary);
  assert.equal(list.limited, true);
  assert.equal(list.entries.length, 100);
  assert.equal(list.entries[99].durationMs, 181234);
  size = 0;
  await assert.rejects(
    spotifyTracks(id, signal, primary),
    /Ponla como pública/,
  );
});
