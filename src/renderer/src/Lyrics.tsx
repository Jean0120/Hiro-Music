import type { PlayerClock } from "./nativeAudio";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MicVocal, Upload } from "lucide-react";
import {
  activeLine,
  normalizeLines,
  parseLrc,
  type LyricLine,
} from "../../lyrics";
import type { LyricsResult } from "../../main/music";
import type { Track } from "../../main/audio";

function useLine(player: PlayerClock | null, lines: LyricLine[]) {
  const [index, setIndex] = useState(-1);
  useEffect(() => {
    if (!player || !lines.length) {
      setIndex(-1);
      return;
    }
    let frame = 0;
    let previous = -1;
    const tick = () => {
      cancelAnimationFrame(frame);
      const next = player.ended
        ? -1
        : activeLine(lines, player.currentTime * 1000);
      if (next !== previous) {
        previous = next;
        setIndex(next);
      }
      if (!player.paused && !player.ended) frame = requestAnimationFrame(tick);
    };
    const events = [
      "playing",
      "pause",
      "seeking",
      "seeked",
      "ended",
      "timeupdate",
    ];
    for (const event of events) player.addEventListener(event, tick);
    tick();
    return () => {
      cancelAnimationFrame(frame);
      for (const event of events) player.removeEventListener(event, tick);
    };
  }, [player, lines]);
  return index;
}

const empty: LyricLine[] = [];
function savedLines(key: string) {
  try {
    return normalizeLines(JSON.parse(localStorage.getItem(key) ?? "null"));
  } catch {
    return [];
  }
}

export function Lyrics({
  track,
  player,
  expanded,
}: {
  track?: Track;
  player: PlayerClock | null;
  expanded: boolean;
}) {
  const id = track?.id;
  const key = "hiromusic:lrc:" + id;
  const [local, setLocal] = useState(() => (id ? savedLines(key) : []));
  const [result, setResult] = useState<LyricsResult | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const lines = local.length
    ? local
    : result && "lines" in result
      ? result.lines
      : empty;
  const index = useLine(player, lines);
  useEffect(() => {
    if (!track || local.length) return;
    let active = true;
    setResult(null);
    void window.runtime
      .lyrics(track)
      .then((response) => {
        if (active) setResult(response);
      })
      .catch(() => {
        if (active) setResult({ error: "No se pudo consultar la letra." });
      });
    return () => {
      active = false;
    };
  }, [track, local.length, retry]);
  useLayoutEffect(() => {
    const container = scroll.current;
    if (!container) return;
    const line = container.children[index] as HTMLElement | undefined;
    if (!line) {
      if (player?.currentTime === 0) container.scrollTop = 0;
      return;
    }
    const center = (smooth: boolean) => {
      const top =
        line.offsetTop - (container.clientHeight - line.offsetHeight) / 2;
      container.scrollTo({
        top,
        behavior:
          smooth &&
          !window.matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "smooth"
            : "instant",
      });
    };
    center(true);
    const observer = new ResizeObserver(() => center(false));
    observer.observe(container);
    return () => observer.disconnect();
  }, [index, expanded, player, lines]);
  async function load(file: File) {
    setError("");
    try {
      if (file.size > 512 * 1024) throw new Error();
      const parsed = parseLrc(await file.text());
      if (!parsed.length) throw new Error();
      setLocal(parsed);
      try {
        localStorage.setItem(key, JSON.stringify(parsed));
      } catch {
        setError("La letra se cargó, pero no se pudo guardar.");
      }
    } catch {
      setError("Elige un archivo LRC con marcas de tiempo válidas.");
    }
  }
  return (
    <div className={"info-card lyrics" + (expanded ? " expanded" : "")}>
      {!expanded && (
        <h3>
          <MicVocal />
          Letra
        </h3>
      )}
      {!id ? (
        <p>Selecciona una pista para consultar la letra.</p>
      ) : lines.length ? (
        <div
          className="lyric-scroll"
          ref={scroll}
          aria-label="Letra sincronizada"
          tabIndex={0}
        >
          {lines.map((line, i) => (
            <button
              key={i}
              className="lyric-line"
              aria-current={i === index ? "true" : undefined}
              onClick={() => {
                if (player && player.readyState)
                  player.currentTime = line.startTime / 1000;
              }}
            >
              {line.text}
            </button>
          ))}
        </div>
      ) : result && "plain" in result && result.plain ? (
        <div className="lyric-scroll plain-lyrics">{result.plain}</div>
      ) : !result ? (
        <p role="status">Buscando letra sincronizada…</p>
      ) : (
        <p>
          {"error" in result
            ? result.error
            : "Esta pista no tiene letra sincronizada disponible."}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {id && ((result && !lines.length) || local.length > 0) && (
        <div className="lyric-actions">
          <input
            ref={input}
            type="file"
            accept=".lrc,text/plain"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void load(file);
            }}
          />
          <button className="soft" onClick={() => input.current?.click()}>
            <Upload />
            {local.length ? "Cambiar LRC" : "Cargar LRC"}
          </button>
          {local.length ? (
            <button
              className="soft"
              onClick={() => {
                localStorage.removeItem(key);
                setLocal([]);
                setError("");
              }}
            >
              Quitar LRC
            </button>
          ) : (
            result &&
            "error" in result && (
              <button className="soft" onClick={() => setRetry((n) => n + 1)}>
                Reintentar
              </button>
            )
          )}
        </div>
      )}
    </div>
  );
}
