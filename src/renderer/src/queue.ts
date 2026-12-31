import type { Track } from "../../main/audio";
export const repeatModes = [
  "off",
  "repeat_playlist",
  "repeat_once",
  "repeat_infinite",
] as const;
export type RepeatMode = (typeof repeatModes)[number];
export function shuffled(items: Track[], position: number) {
  const seen = new Set([items[position].id]);
  const rest = items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [items[position], ...rest];
}
export function nextPosition(length: number, index: number, mode: RepeatMode) {
  if (mode === "repeat_infinite" || mode === "repeat_once") return index;
  if (index + 1 < length) return index + 1;
  return mode === "repeat_playlist" ? 0 : -1;
}
export function chooseRadio(items: Track[], queue: Track[], recent: string[]) {
  const blocked = new Set([...recent, ...queue.map((item) => item.id)]);
  return items.find((item) => !blocked.has(item.id));
}
