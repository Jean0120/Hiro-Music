import test from "node:test";
import assert from "node:assert/strict";
import { studioResults } from "../src/main/studio.ts";
const track = { id: "a", title: "Luz", channel: "Sol", duration: 180 };
const spotify = { title: "Luz", artist: "Sol", durationMs: 180000 };
test("Orden de catálogo y eliminación de IDs repetidos", () => {
  const items = [
    track,
    { ...track, id: "b", title: "Luz (Official Audio)" },
    { ...track, id: "c", channel: "Sol - Topic" },
    { ...track, id: "d", description: "Provided to YouTube by sello" },
    track,
  ];
  assert.deepEqual(
    studioResults(items, "Luz").map((t) => t.id),
    ["c", "d", "b"],
  );
});
test("Canciones filtra vídeos y Todo conserva las variantes sin duplicados", () => {
  const items = [
    { ...track, category: "song" },
    { ...track, id: "b", title: "Luz (Video Oficial)", category: "video" },
    { ...track, id: "c", title: "Luz acústico", category: "video" },
  ];
  assert.deepEqual(
    studioResults(items, "Luz").map((t) => t.id),
    ["a"],
  );
  assert.deepEqual(
    studioResults(items, "Luz acústico").map((t) => t.id),
    ["a", "c"],
  );
  assert.deepEqual(
    studioResults(items, "Luz", undefined, "all").map((t) => t.id),
    ["a", "b", "c"],
  );
});
test("Cada variante requiere una petición explícita", () => {
  assert.equal(
    studioResults(
      [
        { ...track, title: "Luz Video oficialrmxdj" },
        { ...track, title: "Luz RMXXX" },
      ],
      "Luz",
    ).length,
    0,
  );
  for (const term of [
    "Official Video",
    "Video Oficial",
    "MV",
    "Visualizer",
    "Lyric",
    "Lyrics",
    "Letra",
    "Live",
    "En vivo",
    "Cover",
    "Remix",
    "Slowed",
    "Sped up",
  ]) {
    const candidate = {
      ...track,
      category: "song",
      title: "Luz (" + term + ")",
    };
    assert.equal(studioResults([candidate], "Luz").length, 0, term);
    assert.equal(studioResults([candidate], "Luz " + term).length, 1, term);
    const matches = studioResults([candidate], "Sol Luz", spotify);
    if (
      ["Live", "En vivo", "Cover", "Remix", "Slowed", "Sped up"].includes(term)
    )
      assert.ok(matches[0].matchScore < 0);
    else assert.equal(matches.length, 0, term);
  }
  assert.equal(
    studioResults([{ ...track, title: "Luz Live Remix" }], "Luz remix").length,
    0,
  );
  assert.equal(studioResults([{ ...track, duration: 600 }], "Luz").length, 0);
  assert.equal(
    studioResults([{ ...track, title: "Luz (Remix)" }], "Sol Luz", {
      ...spotify,
      title: "Luz Remix",
    }).length,
    1,
  );
});
test("Spotify exige artista, título y duración dentro de ±30 segundos", () => {
  const candidates = [149.999, 150, 180, 210, 210.001, null, 165, 195].map(
    (duration, i) => ({
      ...track,
      category: "song",
      id: String(i),
      duration,
    }),
  );
  assert.deepEqual(
    studioResults(
      [
        ...candidates,
        { ...track, id: "x", channel: "Otro", category: "song" },
        { ...track, id: "y", title: "Mar", category: "song" },
      ],
      "Sol Luz",
      spotify,
    ).map((t) => t.id),
    ["2", "6", "7", "1", "3"],
  );
});
test("El canal del artista gana a una variante y un remix solicitado conserva su prioridad", () => {
  const items = [
    { ...track, id: "live", title: "Luz Live", channel: "Sol - Topic" },
    { ...track, id: "artist", duration: 194 },
    { ...track, id: "audio", title: "Luz Official Audio", duration: 210 },
    { ...track, id: "cover", title: "Luz Cover" },
  ];
  assert.deepEqual(
    studioResults(items, "Sol Luz", spotify).map((item) => item.id),
    ["artist", "audio", "live", "cover"],
  );
  assert.ok(
    studioResults([{ ...track, title: "Luz (Remix)" }], "Sol Luz", {
      ...spotify,
      title: "Luz - Remix",
    })[0].matchScore > 0,
  );
});
test("Spotify prioriza el catálogo y descarta vídeos incluso si duran lo mismo", () => {
  const candidates = [
    { ...track, id: "clip", title: "Luz Video Oficial", category: "song" },
    { ...track, id: "audio", title: "Luz Official Audio" },
    { ...track, id: "topic", channel: "Sol - Topic", duration: 184 },
  ];
  assert.deepEqual(
    studioResults(candidates, "Sol Luz", spotify).map((t) => t.id),
    ["topic", "audio"],
  );
});
