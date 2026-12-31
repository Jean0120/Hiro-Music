import type { SpotifyEntry } from "./store";

export function playlistId(url: URL) {
  if (
    url.protocol !== "https:" ||
    url.hostname !== "open.spotify.com" ||
    url.username ||
    url.password ||
    url.port
  )
    return;
  return url.pathname.match(
    /^\/(?:intl-[a-z-]+\/)?playlist\/([a-zA-Z0-9]{22})\/?$/i,
  )?.[1];
}

type Page = { name: string; total: number; offset: number; items: unknown[] };
export type PublicReader = (offset: number, limit: number) => Promise<Page>;
type SpotifyList = { name: string; entries: SpotifyEntry[]; limited: boolean };
const pageSize = 100;
function track(value: unknown): SpotifyEntry {
  if (!value || typeof value !== "object") throw new Error();
  const { title, artist, durationMs } = value as Record<string, unknown>;
  if (
    typeof title !== "string" ||
    !title.trim() ||
    typeof artist !== "string" ||
    !artist.trim() ||
    typeof durationMs !== "number" ||
    !Number.isSafeInteger(durationMs) ||
    durationMs <= 0
  )
    throw new Error();
  return {
    id: null,
    title: title.trim(),
    channel: artist.trim().replace(/,\s+/g, ", "),
    durationMs,
  };
}

export async function readPages(
  read: PublicReader,
  signal: AbortSignal,
): Promise<SpotifyList> {
  const entries: SpotifyEntry[] = [];
  let name = "",
    total = 0;
  for (let offset = 0; ; offset += pageSize) {
    signal.throwIfAborted();
    const page = await read(offset, pageSize);
    if (offset === 0) {
      total = page.total;
      name = page.name;
    }
    if (
      !Number.isSafeInteger(total) ||
      total < 1 ||
      total > 100000 ||
      page.total !== total ||
      page.offset !== offset ||
      !Array.isArray(page.items) ||
      page.items.length !== Math.min(pageSize, total - offset)
    )
      throw new Error();
    entries.push(...page.items.map(track));
    if (entries.length === total) return { name, entries, limited: false };
  }
}

export function parseEmbed(html: string, id: string): SpotifyList {
  const payload = html.match(
    /<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i,
  )?.[1];
  if (!payload) throw new Error();
  const entity = JSON.parse(payload)?.props?.pageProps?.state?.data?.entity;
  if (
    entity?.uri !== "spotify:playlist:" + id ||
    !Array.isArray(entity.trackList) ||
    !entity.trackList.length
  )
    throw new Error();
  const rows = entity.trackList.slice(0, pageSize);
  const entries = rows.map((row: Record<string, unknown>) =>
    track({ title: row.title, artist: row.subtitle, durationMs: row.duration }),
  );
  return {
    name: typeof entity.title === "string" ? entity.title : "",
    entries,
    limited: rows.length === pageSize,
  };
}

export async function spotifyTracks(
  id: string,
  signal: AbortSignal,
  primary: () => Promise<SpotifyList>,
): Promise<SpotifyList> {
  if (!/^[a-zA-Z0-9]{22}$/.test(id)) throw new Error("Enlace inválido.");
  try {
    return await primary();
  } catch {
    signal.throwIfAborted();
    try {
      const response = await fetch(
        "https://open.spotify.com/embed/playlist/" + id,
        {
          signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
          redirect: "error",
        },
      );
      if (!response.ok) throw new Error();
      return parseEmbed(await response.text(), id);
    } catch {
      signal.throwIfAborted();
      throw new Error(
        "No se pudo leer la playlist de Spotify. Ponla como pública y comprueba el enlace y tu conexión.",
      );
    }
  }
}
