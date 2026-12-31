import test from "node:test";
import assert from "node:assert/strict";
import { activeLine, parseLrc, normalizeLines } from "../src/lyrics.ts";

test("El resaltado respeta los milisegundos, las pausas y los saltos hacia atrás", () => {
  const lines = normalizeLines([
    { text: "Dos", startTime: 1850, endTime: 2400 },
    { text: "Uno", startTime: 250, endTime: 1200 },
    { text: "Inválida", startTime: 1, endTime: 0 },
  ]);
  assert.deepEqual(
    [249, 250, 1199, 1200, 1850, 2400, 700].map((ms) => activeLine(lines, ms)),
    [-1, 0, 0, -1, 1, -1, 0],
  );
});

test("LRC con desplazamiento, marcas repetidas y un intervalo vacío", () => {
  const lines = parseLrc(
    "[offset:+100]\n[00:00.20][00:04.500]Uno\r\n[00:01.75]Dos\n[00:02.00]",
  );
  assert.deepEqual(
    lines.map((line) => line.startTime),
    [300, 1850, 4600],
  );
  assert.equal(activeLine(lines, 2200), -1);
  assert.equal(activeLine(lines, 4600), 2);
  assert.deepEqual(parseLrc("Texto sin tiempos"), []);
});
