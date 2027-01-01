import { useState, useEffect, useRef } from "react";
import { Waves, Mic, Monitor, Play, Search } from "lucide-react";
import { Artwork } from "./Desktop";
import { Modal } from "./PlaylistDialog";
import { normalize } from "../../main/studio";
import type { Recognition } from "../../main/recognition";
import type { Playlist } from "../../main/store";
import type { Track } from "../../main/audio";

async function capture(system: boolean, signal: AbortSignal) {
  const stream = system
    ? await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
    : await navigator.mediaDevices.getUserMedia({ audio: true });
  const stop = () => stream.getTracks().forEach((track) => track.stop());
  try {
    signal.throwIfAborted();
    stream.getVideoTracks().forEach((track) => track.stop());
    const audio = stream.getAudioTracks()[0];
    if (!audio) throw new Error();
    const recorder = new MediaRecorder(new MediaStream([audio]), {
      mimeType: "audio/webm;codecs=opus",
      audioBitsPerSecond: 64000,
    });
    const bytes = await new Promise<Blob>((resolve, reject) => {
      const timer = setTimeout(() => recorder.stop(), 7000);
      const cancel = () => {
        clearTimeout(timer);
        if (recorder.state !== "inactive") recorder.stop();
        reject(new Error());
      };
      signal.addEventListener("abort", cancel, { once: true });
      recorder.ondataavailable = (e) => resolve(e.data);
      recorder.onerror = cancel;
      audio.onended = cancel;
      recorder.start();
    });
    return new Uint8Array(await bytes.arrayBuffer());
  } finally {
    stop();
  }
}

export function Identify({
  close,
  lists,
  add,
  play,
  browse,
  create,
}: {
  close: () => void;
  lists: Playlist[];
  add: (list: Playlist, items: Track[]) => Promise<number>;
  play: (t: Track) => void;
  browse: (q: string) => void;
  create: () => void;
}) {
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] =
    useState<Exclude<Recognition, { error: string }>>();
  const [track, setTrack] = useState<Track>();
  const [coverFailed, setCoverFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState("");
  const [system, setSystem] = useState(false);
  const mobile = !!window.runtime.native;
  const attempt = useRef<AbortController | null>(null);
  useEffect(() => () => attempt.current?.abort(), []);
  async function listen(pc: boolean) {
    setSystem(pc);
    setError("");
    setStatus("Escuchando durante 7 segundos…");
    const controller = new AbortController();
    attempt.current = controller;
    const { signal } = controller;
    try {
      const bytes =
        mobile && window.runtime.native
          ? await window.runtime.native.recordMicrophone(signal, 7000)
          : await capture(pc, signal);
      signal.throwIfAborted();
      setStatus("Identificando canción…");
      const match = await window.runtime.identify(bytes);
      signal.throwIfAborted();
      if ("error" in match) {
        setError(match.error);
        return;
      }
      setResult(match);
      setStatus("Buscando la versión de estudio…");
      const matches = await window.runtime.lookup(
        (match.artist + " " + match.title).slice(0, 200),
      );
      signal.throwIfAborted();
      const artist = normalize(match.artist.split(/[,;&]/)[0]);
      const title = normalize(match.title);
      const cleanTitle = (raw: string) =>
        normalize(raw).replace(/ (official audio|audio oficial)$/, "");
      const hasPhrase = (haystack: string, needle: string) =>
        !!needle && (" " + haystack + " ").includes(" " + needle + " ");
      const candidate =
        matches.find(
          (t) =>
            cleanTitle(t.title) === title &&
            hasPhrase(normalize(t.channel + " " + t.title), artist),
        ) ??
        matches.find(
          (t) =>
            hasPhrase(cleanTitle(t.title), title) &&
            hasPhrase(normalize(t.channel + " " + t.title), artist),
        ) ??
        matches[0];
      setTrack(candidate);
      if (!candidate)
        setMessage(
          "No encontré una versión de estudio exacta. Puedes buscarla en Hiro Music.",
        );
    } catch (err) {
      if (!signal.aborted)
        setError(
          mobile
            ? err instanceof Error && /permiso|denegado/i.test(err.message)
              ? err.message
              : "No se pudo acceder al micrófono. Revisa el permiso de micrófono en Ajustes."
            : pc
              ? "No se pudo captar el audio del PC. Revisa el dispositivo de salida."
              : "No se pudo acceder al micrófono. Revisa los permisos de Windows.",
        );
    } finally {
      if (!signal.aborted) setStatus("");
    }
  }
  return (
    <Modal title="Identificar canción" close={close}>
      <div className="identify">
        {result ? (
          <>
            <div className="recognition-cover">
              {result.cover && !coverFailed ? (
                <img
                  src={result.cover}
                  alt="Portada"
                  referrerPolicy="no-referrer"
                  onError={() => setCoverFailed(true)}
                />
              ) : track ? (
                <Artwork track={track} large />
              ) : (
                <Waves />
              )}
            </div>
            <h2>{result.title}</h2>
            <p>{result.artist}</p>
            <div className="chips">
              <button
                className="pill accent"
                disabled={!track}
                onClick={() => {
                  if (track) {
                    play(track);
                    close();
                  }
                }}
              >
                <Play />
                Reproducir ahora
              </button>
              <button
                className="pill"
                disabled={!track}
                onClick={() => setAdding(!adding)}
              >
                Agregar a una playlist
              </button>
              <button
                className="pill"
                onClick={() => {
                  browse((result.artist + " " + result.title).slice(0, 200));
                  close();
                }}
              >
                <Search />
                Buscar en Hiro Music
              </button>
            </div>
            {adding && track && (
              <div className="manage-items">
                {lists.map((list) => (
                  <button
                    className="pill"
                    key={list.id}
                    onClick={async () => {
                      try {
                        const count = await add(list, [track]);
                        setMessage(
                          count
                            ? "Añadida a " + list.name
                            : "Ya está en " + list.name,
                        );
                        setAdding(false);
                      } catch {
                        setMessage("No se pudo añadir la canción.");
                      }
                    }}
                  >
                    {list.name}
                  </button>
                ))}
                {!lists.length && (
                  <button
                    className="pill"
                    onClick={() => {
                      close();
                      create();
                    }}
                  >
                    Crear playlist
                  </button>
                )}
              </div>
            )}
          </>
        ) : (
          <>
            <div className={status ? "listen active" : "listen"}>
              <Waves />
            </div>
            {error && (
              <>
                <p role="alert">{error}</p>
                <button
                  className="pill accent"
                  onClick={() => void listen(system)}
                >
                  Reintentar
                </button>
              </>
            )}
            {!status && (
              <>
                <p>
                  {mobile
                    ? "Toca Micrófono para escuchar 7 segundos. El audio actual se pausará y solo se enviará la huella acústica a Shazam."
                    : "Elige una fuente para escuchar 7 segundos. Solo se envía la huella acústica a Shazam."}
                </p>
                <div className="chips">
                  <button
                    className="pill accent"
                    onClick={() => void listen(false)}
                  >
                    <Mic />
                    Micrófono
                  </button>
                  {!mobile && (
                    <button className="pill" onClick={() => void listen(true)}>
                      <Monitor />
                      Audio del PC / Pestaña
                    </button>
                  )}
                </div>
              </>
            )}
          </>
        )}
        <p role="status">{status || message}</p>
      </div>
    </Modal>
  );
}
