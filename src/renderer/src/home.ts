import { useEffect, useMemo, useState } from "react";
import type { Track } from "../../main/audio";
import { normalize } from "../../main/studio";

type Listen = { track: Track; at: number };
type Cache = { at: number; tracks: Track[] };
function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Se conserva la sesión en memoria */
  }
}
const artist = (track: Track) =>
  normalize(track.channel.replace(/\s*-\s*topic$/i, ""));
function compact(track: Track): Track {
  const { id, title, channel, duration } = track;
  return {
    id,
    title,
    channel,
    duration,
    ...("artwork" in track ? { artwork: track.artwork } : {}),
  };
}
export function useHome(visible: boolean, favorites: Track[], user: string) {
  const historyKey = "hiromusic:recent:" + user;
  const cacheKey = "hiromusic:recommendations:" + user;
  const [history, setHistory] = useState(() => read<Listen[]>(historyKey, []));
  const [cache, setCache] = useState(() =>
    read<Cache>(cacheKey, { at: 0, tracks: [] }),
  );
  const [busy, setBusy] = useState(false);

  const [failed, setFailed] = useState(false);
  const recent = useMemo(
    () =>
      Array.from(
        new Map(
          history
            .slice()
            .reverse()
            .map((item) => [item.track.id, item.track]),
        ).values(),
      )
        .reverse()
        .slice(0, 8),
    [history],
  );
  const seeds = useMemo(() => {
    const scores = new Map<string, { track: Track; count: number }>();
    for (const track of [...history.map((item) => item.track), ...favorites]) {
      const key = artist(track);
      const prev = scores.get(key);
      if (prev) prev.count++;
      else scores.set(key, { track, count: 1 });
    }
    return Array.from(scores.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 3)
      .map((item) => item.track);
  }, [history, favorites]);
  const recommendations = useMemo(() => {
    const blocked = new Set(
      [...history.map((item) => item.track), ...favorites].map((t) => t.id),
    );
    const seen = new Set(
      [...history.map((item) => item.track), ...favorites].map(
        (t) => normalize(t.title) + " " + artist(t),
      ),
    );
    return cache.tracks.filter((t) => {
      const key = normalize(t.title) + " " + artist(t);
      if (blocked.has(t.id) || seen.has(key)) return false;
      seen.add(key);
      blocked.add(t.id);
      return true;
    });
  }, [cache, history, favorites]);
  useEffect(() => {
    if (!visible || !seeds.length || Date.now() - cache.at < 10800000) return;
    let active = true;
    setBusy(true);
    setFailed(false);
    void Promise.allSettled(seeds.map((t) => window.runtime.radio(t))).then(
      (results) => {
        if (!active) return;
        const tracks = results.flatMap((r) =>
          r.status === "fulfilled" ? r.value.slice(0, 12) : [],
        );
        const next = {
          at: Date.now(),
          tracks: tracks.length ? tracks.map(compact) : cache.tracks,
        };
        setCache(next);
        if (tracks.length) save(cacheKey, next);
        setFailed(!tracks.length);
        setBusy(false);
      },
    );
    return () => {
      active = false;
    };
  }, [visible, seeds, cache]);
  function remember(track: Track) {
    const next = [{ track: compact(track), at: Date.now() }, ...history].slice(
      0,
      60,
    );
    setHistory(next);
    save(historyKey, next);
  }
  function refresh() {
    setCache({ ...cache, at: 0 });
  }
  return {
    recent,
    recommendations,
    remember,
    refresh,
    busy,
    failed,
    hasSeeds: seeds.length > 0,
  };
}
