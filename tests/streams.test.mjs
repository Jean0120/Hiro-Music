import test from "node:test";
import assert from "node:assert/strict";
import { StreamResolver } from "../src/main/streams.ts";

test("Dos precargas como máximo y el clic reutiliza la solicitud en curso", async () => {
  const calls = [];
  const resolver = new StreamResolver(async (id, signal) => {
    const gate = Promise.withResolvers();
    calls.push({ id, signal, gate });
    await gate.promise;
    return ["https://test.googlevideo.com/" + id];
  });
  resolver.warm("a");
  resolver.warm("b");
  resolver.warm("c");
  const play = resolver.resolve("a", new globalThis.AbortController().signal);
  assert.deepEqual(
    calls.map((c) => c.id),
    ["a", "b"],
  );
  calls[0].gate.resolve();
  assert.deepEqual(await play, ["https://test.googlevideo.com/a"]);
  assert.deepEqual(
    await resolver.resolve("a", new globalThis.AbortController().signal),
    await play,
  );
  assert.deepEqual(
    calls.map((c) => c.id),
    ["a", "b", "c"],
  );
  resolver.cancelWarm();
  assert.equal(calls[1].signal.aborted, true);
  assert.equal(calls[2].signal.aborted, true);
  calls[1].gate.resolve();
  calls[2].gate.resolve();
});
test("Cancelar la precarga no interrumpe una pista que el usuario ya eligió", async () => {
  const gate = Promise.withResolvers();
  let active;
  const resolver = new StreamResolver(async (_id, signal) => {
    active = signal;
    await gate.promise;
    return ["https://test.googlevideo.com/a"];
  });
  resolver.warm("a");
  const play = resolver.resolve("a", new globalThis.AbortController().signal);
  resolver.cancelWarm();
  assert.equal(active.aborted, false);
  gate.resolve();
  assert.equal((await play).length, 1);
});
