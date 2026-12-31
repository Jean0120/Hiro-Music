export type LyricLine = { text: string; startTime: number; endTime: number };

export function normalizeLines(input: unknown): LyricLine[] {
  if (!Array.isArray(input) || input.length > 5000) return [];
  const lines: LyricLine[] = [];
  for (const value of input as unknown[]) {
    if (!value || typeof value !== "object") continue;
    const { text, startTime, endTime } = value as Record<string, unknown>;
    if (
      typeof text !== "string" ||
      !text.trim() ||
      text.length > 2000 ||
      typeof startTime !== "number" ||
      typeof endTime !== "number" ||
      !Number.isFinite(startTime) ||
      !Number.isFinite(endTime) ||
      startTime < 0 ||
      endTime <= startTime
    )
      continue;
    lines.push({ text: text.trim(), startTime, endTime });
  }
  return lines.sort((a, b) => a.startTime - b.startTime);
}

export function activeLine(lines: LyricLine[], ms: number) {
  let low = 0,
    high = lines.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (lines[middle].startTime <= ms) low = middle + 1;
    else high = middle;
  }
  return low > 0 && ms < lines[low - 1].endTime ? low - 1 : -1;
}

export function parseLrc(content: string) {
  const offset = Number(content.match(/\[offset:([+-]?\d+)\]/i)?.[1] ?? 0);
  const cues: { startTime: number; text: string }[] = [];
  for (const line of content.split(/\r?\n/)) {
    const tags = [
      ...line.matchAll(/\[(\d{1,4}):([0-5]?\d)(?:[.:](\d{1,3}))?\]/g),
    ];
    const last = tags.at(-1);
    if (!last) continue;
    const text = line.slice((last.index ?? 0) + last[0].length).trim();
    for (const tag of tags) {
      const startTime = Math.max(
        0,
        (Number(tag[1]) * 60 + Number(tag[2])) * 1000 +
          Number((tag[3] ?? "").padEnd(3, "0")) +
          offset,
      );
      cues.push({ startTime, text });
    }
  }
  cues.sort((a, b) => a.startTime - b.startTime);
  return normalizeLines(
    cues.map((cue, i) => ({
      ...cue,
      endTime: cues[i + 1]?.startTime ?? Number.MAX_SAFE_INTEGER,
    })),
  );
}
