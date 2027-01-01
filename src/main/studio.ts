export type Candidate = {
  id: string;
  title: string;
  channel: string;
  duration: number | null;
  description?: string;
  category?: "song" | "video";
  artwork?: string;
  matchScore?: number;
};
export type SearchMode = "songs" | "all";
export type SpotifyTrack = {
  title: string;
  artist: string;
  durationMs: number;
};

export const normalize = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const variants = [
  "official video",
  "video oficial",
  "mv",
  "visualizer",
  "lyric",
  "lyrics",
  "letra",
  "live",
  "en vivo",
  "cover",
  "remix",
  "slowed",
  "sped up",
  "espanol",
  "version",
  "acustico",
  "acoustic",
  "extended",
  "re prompt",
  "reaction",
  "reactions",
  "reaccion",
  "reacciones",
  "compilation",
  "compilacion",
  "recopilacion",
  "playlist",
  "full album",
  "album completo",
  "mix",
  "medley",
  "megamix",
];
const contains = (text: string, phrase: string) =>
  (" " + text + " ").includes(" " + phrase + " ");
export function requestedVariants(query: string) {
  const text = normalize(query);
  return variants.filter((term) => contains(text, term));
}
export const rank = (item: Candidate) => {
  if (
    item.category === "song" ||
    /-\s*topic\s*$/i.test(item.channel) ||
    /provided to youtube by/i.test(item.description ?? "")
  )
    return 2;
  const title = normalize(item.title);
  return contains(title, "official audio") || contains(title, "audio oficial")
    ? 1
    : 0;
};

const penalized = ["live", "en vivo", "cover", "slowed", "sped up", "remix"];
// Un Art Track puede aparecer con otro ID en el catálogo de YouTube Music.
export function catalogTie(entries: Candidate[]) {
  const score = entries[0]?.matchScore;
  if (score === undefined || score < 0) return;
  const tied = entries.filter((item) => item.matchScore === score);
  const songs = tied.filter((item) => item.category === "song");
  if (songs.length !== 1 || tied.length < 2) return;
  const song = songs[0];
  const artist = normalize(song.channel.replace(/\s*-\s*topic$/i, ""));
  if (!artist || song.duration === null) return;
  const sameRecording = tied.every(
    (item) =>
      item === song ||
      (item.category !== "video" &&
        /provided to youtube by/i.test(item.description ?? "") &&
        normalize(item.title) === normalize(song.title) &&
        normalize(item.channel.replace(/\s*-\s*topic$/i, "")) === artist &&
        item.duration === song.duration),
  );
  if (sameRecording) return song;
}

export function bestVersions(entries: Candidate[], durationMs: number) {
  const first = entries[0];
  if (!first || first.duration === null) return [];
  if (first.matchScore !== undefined) {
    const catalog = catalogTie(entries);
    return catalog
      ? [catalog]
      : entries.filter((item) => item.matchScore === first.matchScore);
  }
  const delta = Math.abs(Math.round(first.duration * 1000) - durationMs);
  return entries.filter(
    (item) =>
      item.duration !== null &&
      rank(item) === rank(first) &&
      Math.abs(Math.round(item.duration * 1000) - durationMs) === delta,
  );
}

export function studioResults(
  candidates: Candidate[],
  query: string,
  spotify?: SpotifyTrack,
  mode: SearchMode = "songs",
) {
  const requested = normalize(spotify?.title ?? query);
  const allowed = requestedVariants(requested);
  const excluded = variants.filter(
    (term) =>
      !contains(requested, term) && !(spotify && penalized.includes(term)),
  );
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
  ].some((term) => contains(requested, term));
  const artist = normalize(spotify?.artist ?? "");
  const artists =
    spotify?.artist.split(",").map(normalize).filter(Boolean) ?? [];
  const scored = candidates.flatMap((item) => {
    const title = normalize(item.title).replace(/\brmx+\b/g, "remix");
    const channel = normalize(
      item.channel
        .replace(/\s*-\s*topic\s*$/i, "")
        .replace(/\s+(official|oficial|vevo)$/i, ""),
    );
    const official =
      artists.includes(channel) ||
      artists.includes(channel.replace(/(vevo|official|oficial)$/, "").trim());
    const priority = rank(item);
    if (mode === "all" && !spotify) return [{ item, priority, difference: 0 }];
    if (!spotify && !priority && !allowed.some((term) => contains(title, term)))
      return [];
    if (excluded.some((term) => contains(title, term))) return [];
    if (excluded.includes("video oficial") && /\bvideo oficialrmx/.test(title))
      return [];
    if (excluded.includes("remix") && /\brmx+\b/.test(title)) return [];
    if (
      spotify &&
      variants.some(
        (term) => contains(requested, term) && !contains(title, term),
      )
    )
      return [];
    if (!spotify && !longRequested && (item.duration ?? 0) >= 600) return [];
    const difference =
      spotify && item.duration !== null
        ? Math.abs(Math.round(item.duration * 1000) - spotify.durationMs)
        : 0;
    if (
      spotify &&
      (!artist ||
        !requested ||
        !Number.isFinite(spotify.durationMs) ||
        spotify.durationMs <= 0 ||
        item.duration === null ||
        !Number.isFinite(item.duration) ||
        item.duration <= 0 ||
        difference > 30000 ||
        !contains(title, requested) ||
        !artists.some(
          (name) =>
            contains(normalize(item.channel + " " + item.title), name) ||
            official,
        ))
    )
      return [];
    if (!spotify) return [{ item, priority, difference }];
    const penalty = penalized.filter(
      (term) => contains(title, term) && !contains(requested, term),
    ).length;
    const source =
      priority === 2 ? 60 : priority === 1 ? 50 : official ? 45 : 0;
    const score =
      source +
      (difference <= 15000 ? 40 : 20) -
      difference / 1000 -
      penalty * 120;
    return [
      { item: { ...item, matchScore: score }, priority: score, difference },
    ];
  });
  scored.sort((a, b) => b.priority - a.priority || a.difference - b.difference);
  const seen = new Set<string>();
  return scored
    .filter(({ item }) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    })
    .map(({ item }) => ({
      id: item.id,
      title: item.title,
      channel: item.channel,
      duration: item.duration,
      category: item.category,
      description: item.description,
      artwork: item.artwork,
      matchScore: item.matchScore,
    }));
}
