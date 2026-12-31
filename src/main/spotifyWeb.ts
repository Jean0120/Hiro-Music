import { chromium } from "playwright-core";
import { setTimeout as delay } from "node:timers/promises";
import { readPages } from "./spotify";

// Solo se leen las filas públicas que Spotify muestra en su propio reproductor web.
function visibleRows(next: number) {
  const viewport = document.querySelector<HTMLElement>(
    ".main-view-container__scroll-node-child",
  )?.parentElement;
  const rows = Array.from(
    document.querySelectorAll<HTMLElement>(
      '[data-testid="playlist-tracklist"] [data-testid="tracklist-row"]',
    ),
  );
  const items = rows.map((row) => {
    const position =
      Number(row.closest("[aria-rowindex]")?.getAttribute("aria-rowindex")) - 2;
    const title =
      row.querySelector<HTMLElement>('a[href*="/track/"]')?.innerText;
    const artist = Array.from(
      row.querySelectorAll<HTMLElement>('a[href*="/artist/"]'),
    )
      .map((a) => a.innerText)
      .join(", ");
    const time = row.innerText
      .trim()
      .split("\n")
      .at(-1)
      ?.match(/^(\d+):(\d{2})$/);
    const durationMs = time
      ? (Number(time[1]) * 60 + Number(time[2])) * 1000
      : 0;
    return { position, title, artist, durationMs };
  });
  if (viewport && rows.length) {
    const start = items[0].position;
    const last = items.findLastIndex((item) => item.position >= next);
    if (start > next)
      viewport.scrollTop -= Math.floor(viewport.clientHeight * 0.4);
    else if (last >= 0) {
      const boundary =
        rows[last].getBoundingClientRect().bottom -
        viewport.getBoundingClientRect().top;
      viewport.scrollTop += Math.min(
        Math.floor(viewport.clientHeight * 0.7),
        Math.max(0, Math.floor(boundary - viewport.clientHeight * 0.25)),
      );
    }
  }
  return {
    items,
    atEnd:
      !!viewport &&
      viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 2,
  };
}
function metadata(html: string, id: string) {
  const state = html.match(
    /<script\b[^>]*\bid="initialState"[^>]*>([\s\S]*?)<\/script>/i,
  )?.[1];
  if (!state) return null;
  const data = JSON.parse(Buffer.from(state, "base64").toString("utf8"));

  const playlist = data.entities?.items?.["spotify:playlist:" + id];
  return { name: playlist?.name, total: playlist?.content?.totalCount };
}

export async function readPublicPlaylist(id: string, signal: AbortSignal) {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
  const options = { headless: true, timeout: 12000 };
  const browser = await chromium
    .launch({ ...options, channel: "chrome" })
    .catch(() => {
      timeout.throwIfAborted();
      return chromium.launch({ ...options, channel: "msedge" });
    });
  const abort = () => {
    void browser.close().catch(() => {});
  };
  timeout.addEventListener("abort", abort, { once: true });
  try {
    timeout.throwIfAborted();
    const page = await browser.newPage({
      viewport: { width: 1200, height: 1000 },
    });
    await page.route("**/*", (route) =>
      route.request().resourceType() === "media"
        ? route.abort()
        : route.continue(),
    );
    const url = "https://open.spotify.com/playlist/" + id;
    const response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 15000,
    });
    if (page.url() !== url) throw new Error();
    if (!response?.ok()) throw new Error();
    const publicPage = await fetch(url, { signal: timeout, redirect: "error" });
    if (!publicPage.ok) throw new Error();
    const info = metadata(await publicPage.text(), id);
    if (!info || !Number.isSafeInteger(info.total) || info.total <= 0)
      throw new Error();
    await page.waitForSelector(
      '[data-testid="playlist-tracklist"] [data-testid="tracklist-row"]',
      {
        timeout: 10000,
      },
    );
    const cache = new Map<number, unknown>();
    let next = 0;
    return await readPages(async (offset, limit) => {
      const end = Math.min(offset + limit, info.total);
      let stalled = 0;
      while (next < end) {
        await delay(140, undefined, { signal: timeout });
        const batch = await page.evaluate(visibleRows, next);
        const before = next;
        for (const row of batch.items) {
          if (
            row.position >= next &&
            row.position < info.total &&
            row.title &&
            row.artist &&
            row.durationMs
          )
            cache.set(row.position, row);
        }
        while (cache.has(next)) next++;
        stalled = next === before ? stalled + 1 : 0;
        if (stalled > 20 || (batch.atEnd && stalled > 5)) throw new Error();
      }
      return {
        name: typeof info.name === "string" ? info.name : "",
        total: info.total,
        offset,
        items: Array.from({ length: end - offset }, (_, i) =>
          cache.get(offset + i),
        ),
      };
    }, timeout);
  } finally {
    timeout.removeEventListener("abort", abort);
    await browser.close().catch(() => {});
  }
}
