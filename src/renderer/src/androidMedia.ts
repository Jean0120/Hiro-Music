import { CapacitorHttp } from "@capacitor/core";
import {
  normalize,
  requestedVariants,
  studioResults,
  type Candidate,
  type SearchMode,
  type SpotifyTrack,
} from "../../main/studio";
import { parseLrc } from "../../lyrics";
import type { Track } from "../../main/audio";
import type { LyricsResult } from "../../main/music";
import type { CatalogFilter, CatalogItem } from "./nativeAudio";

export type NativeCatalogLookup = (
  query: string,
  filter: CatalogFilter,
) => Promise<CatalogItem[]>;

type VerifiedCandidate = Candidate & { verified?: boolean };

const ALLOWED_ARTWORK_HOSTS = new Set([
  "i.ytimg.com",
  "i9.ytimg.com",
  "yt3.ggpht.com",
  "yt3.googleusercontent.com",
  "lh3.googleusercontent.com",
]);

function validArtwork(raw?: string): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return undefined;
    const host = url.hostname.toLowerCase();
    if (
      ALLOWED_ARTWORK_HOSTS.has(host) ||
      host.endsWith(".ytimg.com") ||
      host.endsWith(".googleusercontent.com")
    ) {
      return url.href;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export async function get(url: string) {
  const response = await CapacitorHttp.get({
    url,
    connectTimeout: 6000,
    readTimeout: 9000,
    responseType: "text",
    headers: { Accept: "text/html,application/json" },
  });
  if (response.status === 404) return null;
  if (response.status !== 200) throw Error("Servicio no disponible");
  return response.data;
}

type Text = { simpleText?: string; runs?: { text: string }[] };
type Video = {
  videoId: string;
  title?: Text;
  headline?: Text;
  ownerText?: Text;
  shortBylineText?: Text;
  lengthText?: Text;
  descriptionSnippet?: Text;
  detailedMetadataSnippets?: { snippetText?: Text }[];
  ownerBadges?: { metadataBadgeRenderer?: { style?: string } }[];
  thumbnail?: {
    thumbnails: { url: string; width?: number; height?: number }[];
  };
};

const text = (t?: Text) =>
  t?.simpleText ?? t?.runs?.map((r) => r.text).join("") ?? "";

function parseDurationText(raw: string): number | null {
  if (!/^\d+(?::\d+)+$/.test(raw.trim())) return null;
  const seconds = raw
    .trim()
    .split(":")
    .reduce((n, s) => n * 60 + Number(s), 0);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

export function videos(data: unknown): VerifiedCandidate[] {
  const items: VerifiedCandidate[] = [];
  function walk(node: unknown) {
    if (!node || typeof node !== "object" || items.length >= 40) return;
    if (
      "videoRenderer" in node ||
      "videoWithContextRenderer" in node ||
      "compactVideoRenderer" in node
    ) {
      const renderer = node as Record<string, Video>;
      const v =
        renderer.videoRenderer ??
        renderer.videoWithContextRenderer ??
        renderer.compactVideoRenderer;
      const duration = parseDurationText(text(v.lengthText));
      if (!duration || !/^[\w-]{11}$/.test(v.videoId)) return;
      const channel = text(v.ownerText ?? v.shortBylineText).trim();
      const title = text(v.title ?? v.headline).trim();
      const description =
        text(v.descriptionSnippet) ||
        text(v.detailedMetadataSnippets?.[0]?.snippetText) ||
        undefined;
      const artwork = validArtwork(v.thumbnail?.thumbnails.at(-1)?.url);
      const verified = !!v.ownerBadges?.some((b) =>
        /VERIFIED|ARTIST/i.test(b.metadataBadgeRenderer?.style ?? ""),
      );
      const isSong =
        /-\s*topic\s*$/i.test(channel) ||
        /provided to youtube by/i.test(description ?? "");
      if (title && channel)
        items.push({
          id: v.videoId,
          title,
          channel,
          duration,
          description,
          artwork,
          category: isSong ? "song" : "video",
          verified,
        });
      return;
    }
    for (const part of Object.values(node)) walk(part);
  }
  walk(data);
  return items;
}

function parseMusicItems(
  data: unknown,
  category: "song" | "video",
): VerifiedCandidate[] {
  const items: VerifiedCandidate[] = [];
  function walk(node: unknown) {
    if (!node || typeof node !== "object" || items.length >= 30) return;
    if ("musicResponsiveListItemRenderer" in node) {
      const r = (node as Record<string, unknown>)
        .musicResponsiveListItemRenderer as Record<string, unknown>;
      const playlistItemData = r?.playlistItemData as
        Record<string, unknown> | undefined;
      const id =
        typeof playlistItemData?.videoId === "string"
          ? playlistItemData.videoId
          : "";
      if (!/^[\w-]{11}$/.test(id)) return;

      const flex = Array.isArray(r.flexColumns)
        ? (r.flexColumns as Record<string, unknown>[])
        : [];
      const colText = (col?: Record<string, unknown>) =>
        text(
          (
            col?.musicResponsiveListItemFlexColumnRenderer as
              Record<string, unknown> | undefined
          )?.text as Text | undefined,
        ).trim();
      const colRuns = (col?: Record<string, unknown>) =>
        (
          (
            (
              col?.musicResponsiveListItemFlexColumnRenderer as
                Record<string, unknown> | undefined
            )?.text as Text | undefined
          )?.runs ?? []
        )
          .map((run) => run.text.trim())
          .filter((part) => part && part !== "•" && part !== "·");

      const title = colText(flex[0]);
      const metaRuns = colRuns(flex[1]);
      const channel = metaRuns[0] || "YouTube Music";
      let duration: number | null = null;
      for (let i = metaRuns.length - 1; i >= 0; i--) {
        const parsed = parseDurationText(metaRuns[i]);
        if (parsed) {
          duration = parsed;
          break;
        }
      }
      if (!title || !duration) return;

      const thumbs = (
        (
          (r.thumbnail as Record<string, unknown> | undefined)
            ?.musicThumbnailRenderer as Record<string, unknown> | undefined
        )?.thumbnail as Record<string, unknown> | undefined
      )?.thumbnails as
        { url: string; width?: number; height?: number }[] | undefined;
      let artwork: string | undefined;
      if (Array.isArray(thumbs)) {
        for (const img of thumbs) {
          const clean = validArtwork(img.url);
          if (clean) artwork = clean;
        }
        if (artwork && artwork.includes("googleusercontent.com/")) {
          artwork = artwork.replace(/=w\d+-h\d+/, "=w544-h544");
        }
      }

      items.push({
        id,
        title,
        channel,
        duration,
        artwork,
        category,
        verified: true,
      });
      return;
    }
    for (const part of Object.values(node)) walk(part);
  }
  walk(data);
  return items;
}

function extract(html: string, key: string) {
  const marker = new RegExp(key + "\\s*=\\s*").exec(html);
  if (!marker) return null;
  const source = html.slice(marker.index + marker[0].length);
  if (source.startsWith("'") || source.startsWith('"')) {
    const quote = source[0];
    let end = 1;
    while (end < source.length && source[end] !== quote)
      end += source[end] === "\\" ? 2 : 1;
    if (end >= source.length) return null;
    const json = source
      .slice(1, end)
      .replace(
        /\\(?:x([a-f\d]{2})|u([a-f\d]{4})|([\\"'/bfnrt]))/gi,
        (_, hex, unicode, escaped) => {
          if (hex || unicode)
            return String.fromCharCode(parseInt(hex || unicode, 16));
          return (
            (
              { b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" } as Record<
                string,
                string
              >
            )[escaped] ?? escaped
          );
        },
      );
    return JSON.parse(json);
  }
  if (!source.startsWith("{")) return null;
  let depth = 0,
    string = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (string && c === "\\") {
      i++;
      continue;
    }
    if (c === '"') string = !string;
    if (string) continue;
    if (c === "{") depth++;
    if (c === "}" && --depth === 0) return JSON.parse(source.slice(0, i + 1));
  }
  throw Error();
}

async function innerTube(
  html: string,
  path: "search" | "player",
  value: string,
) {
  const version = html.match(
    /"INNERTUBE_CLIENT_VERSION"\s*:\s*"([0-9.]+)"/,
  )?.[1];
  if (!version) return null;
  const response = await CapacitorHttp.post({
    url: "https://www.youtube.com/youtubei/v1/" + path,
    headers: { "Content-Type": "application/json" },
    data: {
      context: { client: { clientName: "WEB", clientVersion: version } },
      ...(path === "search" ? { query: value } : { videoId: value }),
    },
    connectTimeout: 6000,
    readTimeout: 9000,
  });
  return response.status === 200 ? response.data : null;
}

async function searchMusicWeb(
  query: string,
  filter: "music_songs" | "music_videos",
): Promise<VerifiedCandidate[]> {
  const params =
    filter === "music_songs"
      ? "Eg-KAQwIARAAGAAgACgAMABqChAEEAUQAxAKEAk%3D"
      : "Eg-KAQwIABABGAAgACgAMABqChAEEAUQAxAKEAk%3D";
  const response = await CapacitorHttp.post({
    url: "https://music.youtube.com/youtubei/v1/search?prettyPrint=false",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://music.youtube.com",
      Referer: "https://music.youtube.com/",
    },
    data: {
      context: {
        client: {
          clientName: "WEB_REMIX",
          clientVersion: "1.20260101.01.00",
          hl: "es",
        },
      },
      query,
      params,
    },
    connectTimeout: 6000,
    readTimeout: 9000,
  });
  if (response.status !== 200) throw Error("YouTube Music no disponible");
  const payload =
    typeof response.data === "string"
      ? JSON.parse(response.data)
      : response.data;
  return parseMusicItems(payload, filter === "music_songs" ? "song" : "video");
}

async function searchWebVideos(query: string): Promise<VerifiedCandidate[]> {
  const html = await get(
    "https://www.youtube.com/results?search_query=" + encodeURIComponent(query),
  );
  if (!html) return [];
  const raw = typeof html === "string" ? html : JSON.stringify(html);
  let items = videos(extract(raw, "ytInitialData"));
  if (!items.length) items = videos(await innerTube(raw, "search", query));
  return items;
}

async function fetchCatalog(
  query: string,
  filter: CatalogFilter,
  nativeCatalog?: NativeCatalogLookup,
): Promise<VerifiedCandidate[]> {
  if (nativeCatalog) {
    try {
      const items = await nativeCatalog(query, filter);
      if (items.length) return items;
    } catch {
      /* Respaldo HTTP directo */
    }
  }
  if (filter === "music_songs" || filter === "music_videos") {
    return searchMusicWeb(query, filter);
  }
  return searchWebVideos(query);
}

const hasWord = (textValue: string, phrase: string) =>
  (" " + textValue + " ").includes(" " + phrase + " ");

const CLEAN_NOISE_TERMS = [
  "lyric",
  "lyrics",
  "letra",
  "live",
  "en vivo",
  "cover",
  "remix",
  "slowed",
  "sped up",
  "karaoke",
  "reaction",
  "reactions",
  "reaccion",
  "reacciones",
  "compilation",
  "compilacion",
  "recopilacion",
  "full album",
  "album completo",
  "tutorial",
];

const VIDEO_CLIP_TERMS = [
  "official video",
  "video oficial",
  "mv",
  "visualizer",
];

function canonicalArtist(channel: string): string {
  return normalize(
    channel
      .replace(/\s*-\s*topic\s*$/i, "")
      .replace(/\s+(official|oficial|vevo|music)$/i, "")
      .replace(/(vevo|official|oficial)$/i, ""),
  );
}

function canonicalTitle(title: string, channel: string): string {
  const artist = canonicalArtist(channel);
  const stripped = title
    .replace(
      /\s*[([](?:official audio|audio oficial|official music video|official video|video oficial|visualizer|hd|4k)[)\]]/gi,
      "",
    )
    .trim();
  let norm = normalize(stripped).replace(/\brmx+\b/g, "remix");
  if (
    artist &&
    norm.startsWith(artist + " ") &&
    norm.length > artist.length + 2
  ) {
    norm = norm.slice(artist.length + 1).trim();
  }
  return norm || normalize(title);
}

function filterUnrequestedDirtyVariants(
  items: VerifiedCandidate[],
  query: string,
): VerifiedCandidate[] {
  const normQuery = normalize(query).replace(/\brmx+\b/g, "remix");
  const blocked = CLEAN_NOISE_TERMS.filter((term) => !hasWord(normQuery, term));
  const longRequested = [
    "long",
    "largo",
    "larga",
    "hora",
    "horas",
    "hour",
    "hours",
    "minutos",
    "minutes",
    "album",
    "compilacion",
    "compilation",
    "playlist",
    "mix",
    "medley",
    "megamix",
    "recopilacion",
  ].some((term) => hasWord(normQuery, term));

  return items.filter((item) => {
    const normTitle = normalize(item.title).replace(/\brmx+\b/g, "remix");
    if (blocked.some((term) => hasWord(normTitle, term))) return false;
    if (!longRequested && (item.duration ?? 0) >= 600) return false;
    return true;
  });
}

function dedupeResults(items: Candidate[], mode: SearchMode): Candidate[] {
  const seenIds = new Set<string>();
  const seenSongs = new Set<string>();
  const seenVideos = new Set<string>();
  const out: Candidate[] = [];

  for (const item of items) {
    if (seenIds.has(item.id)) continue;
    const key =
      canonicalTitle(item.title, item.channel) +
      "::" +
      canonicalArtist(item.channel);
    if (mode === "songs") {
      if (seenSongs.has(key)) continue;
      seenSongs.add(key);
    } else {
      const normTitle = normalize(item.title);
      const isExplicitVideo = VIDEO_CLIP_TERMS.some((term) =>
        hasWord(normTitle, term),
      );
      if (item.category === "song") {
        if (seenSongs.has(key)) continue;
        seenSongs.add(key);
      } else if (isExplicitVideo) {
        if (seenVideos.has(key)) continue;
        seenVideos.add(key);
      } else {
        if (seenSongs.has(key) || seenVideos.has(key)) continue;
        seenVideos.add(key);
      }
    }
    seenIds.add(item.id);
    out.push(item);
  }
  return out;
}

function smartOfficialFallback(
  items: VerifiedCandidate[],
  query: string,
): Candidate[] {
  const clean = filterUnrequestedDirtyVariants(items, query).filter(
    (item) => (item.duration ?? 0) >= 25,
  );
  const normQuery = normalize(query);
  const tokens = normQuery.split(" ").filter((t) => t.length >= 2);

  const scored = clean.map((item) => {
    const normTitle = normalize(item.title);
    const normChannel = canonicalArtist(item.channel);
    const combined = normTitle + " " + normChannel;
    const matchedTokens = tokens.filter((t) => hasWord(combined, t)).length;
    const exactQueryInTitle = normQuery ? hasWord(normTitle, normQuery) : false;
    const isVideoClip = VIDEO_CLIP_TERMS.some((term) =>
      hasWord(normTitle, term),
    );
    const isOfficialAudio =
      hasWord(normTitle, "official audio") ||
      hasWord(normTitle, "audio oficial");
    const isTopic =
      item.category === "song" ||
      /-\s*topic\s*$/i.test(item.channel) ||
      /provided to youtube by/i.test(item.description ?? "");

    let score = matchedTokens * 15;
    if (exactQueryInTitle) score += 25;
    if (isTopic) score += 60;
    else if (isOfficialAudio) score += 45;
    if (item.verified) score += 20;
    if (
      /\b(official|oficial|vevo)\b/i.test(item.channel) ||
      (normChannel && hasWord(normQuery, normChannel))
    ) {
      score += 15;
    }
    if (isVideoClip && !VIDEO_CLIP_TERMS.some((t) => hasWord(normQuery, t))) {
      score -= 18;
    }
    return { item, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return dedupeResults(
    scored.map(({ item }) => ({
      id: item.id,
      title: item.title,
      channel: item.channel,
      duration: item.duration,
      category: item.category,
      description: item.description,
      artwork: item.artwork,
    })),
    "songs",
  );
}

export async function search(
  query: string,
  mode: SearchMode = "songs",
  spotify?: SpotifyTrack,
  nativeCatalog?: NativeCatalogLookup,
) {
  if (spotify) {
    const [musicSongs, ytVideos] = await Promise.all([
      fetchCatalog(
        spotify.artist.split(",")[0] + " " + spotify.title,
        "music_songs",
        nativeCatalog,
      ).catch(() => []),
      fetchCatalog(query, "videos", nativeCatalog).catch(() => []),
    ]);
    const combined = [...musicSongs, ...ytVideos];
    if (!combined.length)
      throw Error("No se pudo leer el catálogo de YouTube.");
    return studioResults(combined, query, spotify, mode);
  }

  if (mode === "songs") {
    const wantsVariants = requestedVariants(query).length > 0;
    const [musicSongs, musicVideos] = await Promise.all([
      fetchCatalog(query, "music_songs", nativeCatalog).catch(() => []),
      wantsVariants
        ? fetchCatalog(query, "music_videos", nativeCatalog).catch(() => [])
        : Promise.resolve([]),
    ]);

    const primary = dedupeResults(
      studioResults([...musicSongs, ...musicVideos], query, undefined, "songs"),
      "songs",
    );
    if (primary.length) return primary;

    // Fallback inteligente sobre YouTube normal para búsquedas raras
    const ytVideos = await fetchCatalog(query, "videos", nativeCatalog);
    if (!ytVideos.length && !musicSongs.length) {
      throw Error("No se pudo leer el catálogo de YouTube.");
    }
    const strictFallback = dedupeResults(
      studioResults(ytVideos, query, undefined, "songs"),
      "songs",
    );
    if (strictFallback.length) return strictFallback;

    return smartOfficialFallback([...musicSongs, ...ytVideos], query);
  }

  // Pestaña Todo / Videos: canciones limpias de estudio primero + videos limpios de YouTube
  const [musicSongs, ytVideos] = await Promise.all([
    fetchCatalog(query, "music_songs", nativeCatalog).catch(() => []),
    fetchCatalog(query, "videos", nativeCatalog).catch(() => []),
  ]);
  const videosPool = ytVideos.length
    ? ytVideos
    : await fetchCatalog(query, "music_videos", nativeCatalog).catch(() => []);

  if (!musicSongs.length && !videosPool.length) {
    throw Error("No se pudo leer el catálogo de YouTube.");
  }

  const cleanSongs = studioResults(musicSongs, query, undefined, "songs");
  const cleanVideos = filterUnrequestedDirtyVariants(videosPool, query);
  return dedupeResults(
    studioResults([...cleanSongs, ...cleanVideos], query, undefined, "all"),
    "all",
  );
}

export async function lyrics(track: Track): Promise<LyricsResult> {
  const artist = track.channel.replace(/\s*-\s*Topic$/i, "").trim();
  const cleanTitle = track.title
    .replace(/\s*[([](?:official audio|audio oficial)[)\]]/gi, "")
    .replace(/\*+$/g, "")
    .trim();
  const params = new URLSearchParams({
    artist_name: artist,
    track_name: cleanTitle,
  });
  const request = async (path: string) => {
    const data = await get("https://lrclib.net/api/" + path + "?" + params);
    return typeof data === "string" ? JSON.parse(data) : data;
  };
  let row;
  if (track.duration && track.duration <= 3600) {
    params.set("duration", String(Math.round(track.duration)));
    row = await request("get");
    params.delete("duration");
  }
  if (!row) {
    const results = await request("search");
    if (Array.isArray(results)) {
      row = results
        .filter(
          (t) =>
            normalize(t?.trackName ?? "") === normalize(cleanTitle) &&
            normalize(t?.artistName ?? "") === normalize(artist) &&
            (!track.duration || Math.abs(t.duration - track.duration) <= 6),
        )
        .sort(
          (a, b) =>
            Number(!!b.syncedLyrics) - Number(!!a.syncedLyrics) ||
            Math.abs(a.duration - (track.duration ?? 0)) -
              Math.abs(b.duration - (track.duration ?? 0)),
        )[0];
    }
  }
  return {
    lines:
      typeof row?.syncedLyrics === "string" ? parseLrc(row.syncedLyrics) : [],
    plain:
      typeof row?.plainLyrics === "string" ? row.plainLyrics.trim() : undefined,
  };
}
