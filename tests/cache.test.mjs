import test from "node:test";
import assert from "node:assert/strict";
import { MemoryCache } from "../src/main/cache.ts";
test("La caché respeta la caducidad del enlace, el límite de tres horas y el uso reciente", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const cache = new MemoryCache(2);
  cache.set("a", 1);
  cache.set("b", 2);
  assert.equal(cache.get("a"), 1);
  cache.set("c", 3, 2000);
  assert.equal(cache.get("b"), undefined);
  t.mock.timers.tick(1000);
  assert.equal(cache.get("c"), undefined);
  t.mock.timers.tick(10800000 - 1001);
  assert.equal(cache.get("a"), 1);
  t.mock.timers.tick(1);
  assert.equal(cache.get("a"), undefined);
});
