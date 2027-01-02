import type {
  NativeAudio,
  NativeTransitionDetail,
  Player,
} from "./nativeAudio";
import {
  StrictMode,
  type CSSProperties,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import {
  Library,
  Home,
  ShieldCheck,
  Search,
  X,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Download,
  Check,
  ListMusic,
  ChevronLeft,
  ChevronRight,
  Heart,
  MicVocal,
  Maximize2,
  Minimize2,
  LoaderCircle,
  Waves,
  AudioLines,
  Shuffle,
  Repeat,
  Repeat1,
  Radio,
  SlidersVertical,
  MoreHorizontal,
} from "lucide-react";
import {
  chooseRadio,
  shuffled,
  repeatModes,
  nextPosition,
  type RepeatMode,
} from "./queue";
import {
  Artwork,
  IconButton,
  Sidebar,
  UserControls,
  Shelf,
  NowPlaying,
} from "./Desktop";
import type { Runtime } from "../../preload";
import "./style.css";
import { PlaylistDialog, type Management } from "./PlaylistDialog";
import { Identify } from "./Identify";
import fullLogo from "../../assets/hiro-logo-full.jpeg";
import simpleLogo from "../../assets/hiro-logo-simple.jpeg";
document.querySelector<HTMLLinkElement>('link[rel="icon"]')!.href = simpleLogo;
import { Rows } from "./Rows";
import { useHome } from "./home";
import { useEqualizer } from "./Equalizer";
import { useMediaSession } from "./useMediaSession";
declare global {
  interface Window {
    readonly runtime: Runtime & {
      native?: NativeAudio;
      downloadTrack?: (
        track: Track & { artwork?: string },
      ) => ReturnType<Runtime["download"]>;
      deleteDownload?: (id: string) => Promise<boolean>;
    };
  }
}

import type { Track } from "../../main/audio";
import type { Playlist, Entry, SpotifyEntry } from "../../main/store";
import type { SearchMode } from "../../main/studio";
const native = window.runtime.native;
const mobile = !!native;
const prefetchSeconds = 25;
const time = (seconds: number) => {
  const s = Math.floor(seconds);
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
};
for (const key of Object.keys(localStorage)) {
  if (!key.startsWith("sonora:")) continue;
  const mapped = key.replace("sonora:", "hiromusic:");
  const value = localStorage.getItem(key);
  if (value !== null && localStorage.getItem(mapped) === null)
    localStorage.setItem(mapped, value);
  localStorage.removeItem(key);
}
import { Account, ProfileEditor } from "./Account";
import { UpdateModal, useAppUpdater } from "./Updater";
import {
  AddToPlaylistModal,
  TrackContextMenu,
  type TrackMenuState,
} from "./TrackMenu";
import { Cloud, shareCode } from "./cloud";
import { supabase } from "./supabase";
import { Admin } from "./Admin";
import { picture, type Profile } from "./supabase";
function App({
  profile,
  refreshProfile,
}: {
  profile: Profile;
  refreshProfile: () => void;
}) {
  const cloud = useMemo(() => new Cloud(profile.id), [profile.id]);
  const updater = useAppUpdater();
  const [shared, setShared] = useState<Awaited<
    ReturnType<Cloud["shared"]>
  > | null>(null);
  const [editingProfile, setEditingProfile] = useState(false);
  const [admin, setAdmin] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (profile.role !== "admin") setAdmin(false);
  }, [profile.role]);
  const [management, setManagement] = useState<Management | null>(null);
  const [identifying, setIdentifying] = useState(false);
  const [collection, setCollection] = useState<Track[] | null>(null);
  const [viewingFavorites, setViewingFavorites] = useState(false);
  const [mobileLibraryOpen, setMobileLibraryOpen] = useState(false);
  const [trackMenu, setTrackMenu] = useState<TrackMenuState | null>(null);
  const [playlistTarget, setPlaylistTarget] = useState<Track | null>(null);
  const [toast, setToast] = useState("");
  const toastTimer = useRef<number | undefined>(undefined);
  function showToast(text: string) {
    window.clearTimeout(toastTimer.current);
    setToast(text);
    toastTimer.current = window.setTimeout(() => setToast(""), 2600);
  }
  const longPressTimer = useRef<number | undefined>(undefined);
  const longPressOrigin = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickId = useRef<string | null>(null);
  const [picker, setPicker] = useState<number | null>(null);
  const [library, setLibrary] = useState<Track[]>([]);
  const [favorites, setFavorites] = useState<Track[]>([]);
  const [lists, setLists] = useState<Playlist[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const [panel, setPanel] = useState<"new" | "import" | null>(null);
  const [name, setName] = useState("");
  const [link, setLink] = useState("");
  const [limited, setLimited] = useState<number | null>(null);
  const [busyList, setBusyList] = useState(false);
  const list = lists.find((item) => item.id === active);
  const localLists = lists;
  const previewRequest = useRef(0);
  async function preview(value: string) {
    const request = ++previewRequest.current;
    const code = shareCode(value);
    if (!code) return;
    try {
      const result = await cloud.shared(code);
      if (request !== previewRequest.current) return;
      setShared(result);
      setMessage("");
    } catch {
      if (request === previewRequest.current)
        setMessage("No se encontró una playlist pública con ese código.");
    }
  }
  async function submitList() {
    if (busyList) return;
    setBusyList(true);
    setMessage("");
    try {
      if (panel === "import" && shareCode(link) && !shared) {
        await preview(link);
        return;
      }
      const response =
        panel === "new"
          ? { id: await cloud.save(name.trim()) }
          : shared
            ? { id: await cloud.save(name.trim() || shared.name, shared.items) }
            : await window.runtime.importList(link, name);
      if ("error" in response) {
        setMessage(response.error);
        return;
      }
      if (response.id > 0) cloud.markImport(response.id);
      await refresh();
      edit("");
      setActive(response.id);
      setLimited(
        "limited" in response && response.limited ? response.id : null,
      );
      setPanel(null);
      setName("");
      setLink("");
    } catch {
      setMessage("No se pudo guardar la playlist.");
    } finally {
      setBusyList(false);
    }
  }
  async function addTrack(id: number, track: Track) {
    try {
      const target = lists.find((item) => item.id === id);
      if (!target) return;
      await cloud.add(target, [track]);
      await refresh();
      showToast("Guardada en " + target.name);
    } catch {
      setMessage("No se pudo guardar la pista.");
      throw new Error("addTrack failed");
    }
  }
  async function createPlaylistWithTrack(playlistName: string, track: Track) {
    await cloud.save(playlistName, [track]);
    await refresh();
    showToast(`Creada «${playlistName}» con «${track.title}»`);
  }
  async function removeTrackFromPlaylist(targetList: Playlist, track: Track) {
    setLists((prev) =>
      prev.map((item) =>
        item.id === targetList.id
          ? {
              ...item,
              entries: item.entries.filter(
                (entry) => (entry.id ?? entry.match?.selected?.id) !== track.id,
              ),
            }
          : item,
      ),
    );
    try {
      await cloud.removeTrack(targetList, track.id);
      await refresh();
      showToast("Quitada de " + targetList.name);
    } catch {
      await refresh();
      setMessage("No se pudo quitar la canción de la playlist.");
    }
  }
  function addTrackToQueue(track: Track) {
    if (!queue.length) {
      void start([track], 0);
      showToast("Reproduciendo «" + track.title + "»");
      return;
    }
    original.current = [...original.current, track];
    setQueue((prev) => [...prev, track]);
    showToast("Agregada a la cola");
  }
  const [saving, setSaving] = useState<string[]>([]);
  const [downloadPct, setDownloadPct] = useState<Record<string, number>>({});
  const [message, setMessage] = useState("");
  const [retryPlayback, setRetryPlayback] = useState(false);
  const [loading, setLoading] = useState(false);
  const [duration, setDuration] = useState(0);
  const first = useRef<HTMLAudioElement>(null);
  const second = useRef<HTMLAudioElement>(null);
  const activePlayer = useRef<{ current: Player | null }>(
    native ? { current: native } : first,
  );
  const eq = useEqualizer(first, second);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>("off");
  const [autoplay, setAutoplay] = useState(true);
  const original = useRef<Track[]>([]);
  const recent = useRef<string[]>([]);
  const repeated = useRef(false);
  const radio = useRef<Promise<Track | undefined> | null>(null);
  const prepared = useRef<{
    id: string;
    queue: Track[];
    position: number;
    request: ReturnType<Runtime["prepare"]>;
  } | null>(null);
  const standby = () => (activePlayer.current === first ? second : first);
  function release(player: Player) {
    if (native && player === native) {
      native.stop();
      return;
    }
    if (!(player instanceof HTMLAudioElement)) return;
    player.pause();
    if (player.src.startsWith("blob:")) URL.revokeObjectURL(player.src);
    player.removeAttribute("src");
    player.load();
  }
  function cancelPreparation() {
    radio.current = null;
    if (!prepared.current) return;
    prepared.current = null;
    window.runtime.cancelPrepare();
    if (!mobile) release(standby().current!);
  }
  async function prepareNext(player: Player) {
    if (
      player !== activePlayer.current.current ||
      player.paused ||
      player.seeking
    )
      return;
    const remaining = player.duration - player.currentTime;
    if (!Number.isFinite(remaining) || remaining > prefetchSeconds) {
      cancelPreparation();
      return;
    }
    const mode = repeat === "repeat_once" && repeated.current ? "off" : repeat;
    const position = nextPosition(queue.length, index, mode);
    if (position === index || prepared.current) return;
    if (position >= 0) void prepareTrack(queue, position);
    else if (autoplay && current) void prepareRadio();
  }
  function prepareRadio() {
    if (radio.current) return radio.current;
    const task = window.runtime
      .radio(current)
      .then((items) => {
        if (radio.current !== task) return undefined;
        const track = chooseRadio(items, queue, recent.current);
        if (track) void prepareTrack([...queue, track], queue.length);
        return track;
      })
      .catch(() => undefined);
    radio.current = task;
    return task;
  }
  async function prepareTrack(items: Track[], position: number) {
    const next = items[position];
    const task = {
      id: next.id,
      queue: items,
      position,
      request: window.runtime
        .prepare(next.id)
        .catch(() => ({ error: "Precarga interrumpida." })),
    };
    prepared.current = task;
    const result = await task.request;
    if (
      prepared.current !== task ||
      "error" in result ||
      !result.sources.length
    )
      return;
    if (mobile) return;
    const spare = standby().current!;
    spare.src = result.sources[0];
    spare.load();
  }
  const playback = useRef(0);
  const autoPlayOnLoad = useRef<string | null>(null);
  async function refresh() {
    try {
      const data = await cloud.read();
      setFavorites(data.favorites);
      setLibrary(data.downloads);
      setLists(data.playlists);
    } catch {
      setMessage(
        "No se pudo sincronizar la biblioteca. Tus datos locales se conservan.",
      );
      const backup = await window.runtime.library().catch(() => null);
      if (backup) setLibrary(backup.downloads);
    }
  }
  useEffect(() => {
    void refresh();
    const unsub = window.runtime.onUpdated(() => void refresh());
    const offProgress =
      native?.onDownloadProgress((update) => {
        setDownloadPct((prev) => ({ ...prev, [update.id]: update.progress }));
      }) ?? (() => {});
    let timer: number;
    const changed = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refresh(), 300);
    };
    const channel = supabase
      .channel("library:" + profile.id)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "playlists",
          filter: "user_id=eq." + profile.id,
        },
        changed,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "playlist_tracks" },
        changed,
      )
      .subscribe();
    const onLink = (value: string) => {
      void window.runtime.pendingLink();
      openPanel("import");
      setLink(value);
      void preview(value);
    };
    const off = window.runtime.onLink(onLink);
    void window.runtime.pendingLink().then((value) => {
      if (value) onLink(value);
    });
    const players = [first.current, second.current];
    return () => {
      unsub();
      offProgress();
      off();
      window.clearTimeout(timer);
      window.clearTimeout(toastTimer.current);
      window.clearTimeout(longPressTimer.current);
      void supabase.removeChannel(channel);
      playback.current++;
      window.runtime.cancelPlay();
      window.runtime.cancelPrepare();
      window.runtime.cancelWarm();
      window.runtime.cancelSearch();
      native?.stop();
      players.forEach((player) => {
        if (player) release(player);
      });
    };
  }, []);
  useEffect(() => {
    setPicker(null);
    if (list?.source === "spotify") void window.runtime.matchList(list.id);
  }, [list?.id, list?.source]);
  async function choose(position: number, id: string) {
    if (!list) return;
    try {
      const previous = list.entries[position];
      await window.runtime.choose(list.id, position, id);
      await cloud.changeVersion(
        list,
        position,
        previous.id === null ? previous.match?.selected?.id : previous.id,
      );
      await refresh();
      setPicker(null);
      setMessage("");
    } catch {
      setMessage("No se pudo guardar la versión.");
    }
  }
  async function save(track: Track) {
    const id = track.id;
    setMessage("");
    setSaving((items) => [...items, id]);
    setDownloadPct((prev) => ({ ...prev, [id]: 0 }));
    try {
      const response = window.runtime.downloadTrack
        ? await window.runtime.downloadTrack(track)
        : await window.runtime.download(id);
      if ("error" in response) setMessage(response.error);
      else await refresh();
    } catch {
      setMessage("Error al guardar la pista.");
    } finally {
      setSaving((items) => items.filter((item) => item !== id));
      setDownloadPct((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
  }
  async function removeSaved(track: Track) {
    if (!window.runtime.deleteDownload) return;
    setMessage("");
    const ok = await window.runtime.deleteDownload(track.id);
    if (ok) {
      await refresh();
      setMessage("Descarga eliminada del almacenamiento offline.");
    } else {
      setMessage("No se pudo eliminar la descarga.");
    }
  }
  const [mode, setMode] = useState<SearchMode>("songs");
  const [query, setQuery] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<Awaited<
    ReturnType<Runtime["search"]>
  > | null>(null);
  const hoverTimer = useRef<number | undefined>(undefined);
  function hover(id?: string) {
    window.clearTimeout(hoverTimer.current);
    if (id)
      hoverTimer.current = window.setTimeout(
        () => window.runtime.warm(id),
        150,
      );
  }
  useEffect(() => {
    if (result && "entries" in result)
      for (const item of result.entries.slice(0, 2))
        window.runtime.warm(item.id);
    return () => {
      window.clearTimeout(hoverTimer.current);
      window.runtime.cancelWarm();
    };
  }, [result, active, collection]);
  const [pending, setPending] = useState(false);
  const request = useRef(0);
  function edit(value: string) {
    setMessage("");
    setShared(null);
    previewRequest.current++;
    request.current++;
    if (pending) window.runtime.cancelSearch();
    setPending(false);
    setResult(null);
    setQuery(value);
    setHome(false);
    setAdmin(false);
    setCollection(null);
    setViewingFavorites(false);
    setMobileLibraryOpen(false);
    setCategory("Todo");
    setPicker(null);
    setActive(null);
    setPanel(null);
    if (!value) setMode("songs");
  }
  async function search(selected: SearchMode = mode, term = query) {
    if (!term.trim()) return;
    if (
      /^hiromusic:\/\/playlist\//i.test(term) ||
      (/^[a-zA-Z0-9_-]{8,128}$/.test(term) && /[0-9_-]/.test(term))
    ) {
      openPanel("import");
      setLink(term);
      void preview(term);
      return;
    }
    const id = ++request.current;
    setPending(true);
    setResult(null);
    const code = shareCode(term);
    if (code) {
      const match = await cloud.shared(code).catch(() => null);
      if (id !== request.current) return;
      if (match) {
        openPanel("import");
        setLink(term);
        setShared(match);
        setPending(false);
        return;
      }
    }
    const response = await window.runtime.search(term, selected).catch(() => ({
      error: "No se pudo iniciar la búsqueda. Inténtalo de nuevo.",
    }));
    if (id === request.current) {
      setResult(response);
      setPending(false);
    }
  }
  const [queue, setQueue] = useState<Track[]>([]);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [volume, setVolume] = useState(70);
  const [muted, setMuted] = useState(false);
  const scroll = useRef<HTMLElement>(null);
  const current = queue[index];
  const visible: Entry[] =
    result && "entries" in result
      ? result.entries
      : viewingFavorites
        ? favorites
        : (list?.entries ?? collection ?? library);
  const { tracks, playable, positions } = useMemo(() => {
    const playable: Track[] = [];
    const positions: number[] = [];
    const tracks = visible.map((item) => {
      const track = item.id === null ? item.match?.selected : item;
      positions.push(playable.length);
      if (track) playable.push(track);
      return track;
    });
    return { tracks, playable, positions };
  }, [visible]);
  const sameQueue = useMemo(
    () =>
      queue.length === playable.length &&
      queue.every((item, i) => item.id === playable[i].id),
    [queue, playable],
  );
  function versions(song: SpotifyEntry, position: number) {
    const match = song.match;
    if (!match) return <span className="secondary">Buscando…</span>;
    if (!match.options.length)
      return (
        <span className="secondary">
          {match.error ?? "Sin coincidencias dentro de ±30 s"}
        </span>
      );
    return (
      <div className="version-panel">
        <button
          className="soft"
          aria-expanded={picker === position}
          onClick={() => setPicker(picker === position ? null : position)}
        >
          {match.selected ? "Cambiar versión" : "Elegir versión"}
        </button>
      </div>
    );
  }
  const listened = useRef(0);
  const lastTime = useRef(0);
  function recordTime(player: Player) {
    if (player !== activePlayer.current.current) return;
    void prepareNext(player);
    const now = player.currentTime;
    const delta = now - lastTime.current;
    lastTime.current = now;
    setElapsed(Math.floor(now));
    if (
      !mobile &&
      navigator.mediaSession &&
      Number.isFinite(player.duration) &&
      player.duration > 0 &&
      Math.floor(now) !== Math.floor(now - delta)
    )
      navigator.mediaSession.setPositionState({
        position: Math.min(now, player.duration),
        duration: player.duration,
        playbackRate: player.playbackRate,
      });
    if (
      !current ||
      player.paused ||
      player.seeking ||
      delta <= 0 ||
      delta > 1 ||
      listened.current > 30
    )
      return;
    listened.current += delta;
    if (listened.current > 30)
      void window.runtime
        .prefer(current)
        .catch(() => setMessage("No se pudo guardar la preferencia."));
  }
  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
  }, [query, result]);
  useEffect(() => {
    if (native) native.volume = muted ? 0 : volume / 100;
    for (const ref of [first, second])
      if (ref.current) ref.current.volume = muted ? 0 : volume / 100;
  }, [muted, volume]);
  async function start(items: Track[], position: number) {
    if (!items[position] || autoPlayOnLoad.current === items[position].id)
      return;
    const extending =
      items !== queue &&
      items.length === queue.length + 1 &&
      items.slice(0, -1).every((item, i) => item === queue[i]);
    if (items !== queue) {
      if (extending) original.current = [...original.current, items[position]];
      else {
        original.current = items;
        if (shuffle) {
          items = shuffled(items, position);
          position = 0;
        }
      }
    }
    radio.current = null;
    repeated.current = false;
    if (
      repeat === "repeat_once" &&
      current &&
      current.id !== items[position].id
    )
      setRepeat("off");
    recent.current = [
      ...recent.current.filter((id) => id !== items[position].id),
      items[position].id,
    ].slice(-50);
    const token = ++playback.current;
    window.runtime.cancelPlay();
    autoPlayOnLoad.current = items[position].id;
    setPlaying(false);
    setLoading(true);
    const ready = prepared.current;
    const spare = standby().current!;
    const usePrepared =
      !mobile &&
      ready &&
      ready.queue === items &&
      ready.position === position &&
      ready.id === items[position].id &&
      !spare.error;
    if (usePrepared) {
      prepared.current = null;
      const previous = activePlayer.current.current!;
      activePlayer.current = standby();
      release(previous);
    } else {
      cancelPreparation();
      if (native && activePlayer.current.current === native) {
        native.prepareSwitch(items[position]);
      } else {
        release(activePlayer.current.current!);
      }
    }
    const player = activePlayer.current.current!;
    native?.setTrack(items[position]);
    listened.current = 0;
    lastTime.current = 0;
    setQueue(items);
    setIndex(position);
    setElapsed(0);
    setDuration(
      usePrepared && Number.isFinite(player.duration)
        ? Math.ceil(player.duration)
        : (items[position].duration ?? 0),
    );
    setMessage("");
    setRetryPlayback(false);
    try {
      let response = usePrepared ? await ready.request : undefined;
      if (token !== playback.current) return;
      native?.setTrack(items[position]);
      if (!response || "error" in response)
        response = await window.runtime.play(items[position].id);
      if (token !== playback.current) return;
      if ("error" in response) {
        release(player);
        if (mobile && response.error !== "Acceso bloqueado.")
          setRetryPlayback(true);
        setMessage(response.error);
        return;
      }
      for (let attempt = 0; attempt < 2; attempt++) {
        native?.setSources(response.sources);
        for (const source of response.sources) {
          if (
            token !== playback.current ||
            autoPlayOnLoad.current !== items[position].id
          )
            return;
          if (player.src !== source) {
            if (player.src.startsWith("blob:")) URL.revokeObjectURL(player.src);
            player.src = source;
          }
          try {
            eq.resume();
            await player.play();
            return;
          } catch (error) {
            if (token !== playback.current) return;
            if (
              error instanceof DOMException &&
              error.name === "NotAllowedError"
            ) {
              setMessage("Pulsa Reproducir para iniciar el audio.");
              return;
            }
          }
        }
        if (
          attempt ||
          (!mobile &&
            !response.sources.some((url) =>
              url.startsWith("hiromusic://stream/"),
            ))
        )
          break;
        response = await window.runtime.play(items[position].id, true);
        if (token !== playback.current) return;
        if ("error" in response) {
          release(player);
          if (mobile && response.error !== "Acceso bloqueado.")
            setRetryPlayback(true);
          setMessage(response.error);
          return;
        }
      }
      release(player);
      if (mobile) setRetryPlayback(true);
      setMessage(
        mobile
          ? "No se pudo reproducir el audio de esta pista."
          : "No se pudo abrir el audio de este vídeo. Prueba otra versión.",
      );
    } catch {
      if (token === playback.current)
        setMessage("No se pudo iniciar el audio. Inténtalo de nuevo.");
    } finally {
      if (token === playback.current) {
        autoPlayOnLoad.current = null;
        setLoading(false);
      }
    }
  }
  function move(offset: number) {
    if (queue.length)
      void start(queue, (index + offset + queue.length) % queue.length);
  }
  function toggleShuffle() {
    if (!current) return;
    cancelPreparation();
    if (shuffle) {
      const restored = original.current;
      setQueue(restored);
      setIndex(restored.indexOf(current));
    } else {
      original.current = queue;
      setQueue(shuffled(queue, index));
      setIndex(0);
    }
    setShuffle(!shuffle);
  }
  function cycleRepeat() {
    cancelPreparation();
    repeated.current = false;
    setRepeat(
      repeatModes[(repeatModes.indexOf(repeat) + 1) % repeatModes.length],
    );
  }
  async function finish(player: Player) {
    if (player !== activePlayer.current.current || !current) return;
    let mode = repeat;
    if (mode === "repeat_once" && repeated.current) {
      mode = "off";
      setRepeat("off");
      repeated.current = false;
    }
    const next = nextPosition(queue.length, index, mode);
    if (next === index) {
      repeated.current = mode === "repeat_once";
      player.currentTime = 0;
      lastTime.current = 0;
      const token = playback.current;
      await player.play().catch(() => {
        if (token === playback.current && player.paused)
          setMessage("No se pudo repetir la canción.");
      });
    } else if (next >= 0) void start(queue, next);
    else if (autoplay) {
      const task = prepareRadio();
      const track = await task;
      if (radio.current !== task || !player.ended) return;
      if (track)
        void start(prepared.current?.queue ?? [...queue, track], queue.length);
      else setMessage("No hay más canciones disponibles para Radio.");
    }
  }
  function pause() {
    const player = activePlayer.current.current!;
    if (autoPlayOnLoad.current) {
      playback.current++;
      autoPlayOnLoad.current = null;
      window.runtime.cancelPlay();
      window.runtime.cancelPrepare();
      cancelPreparation();
      release(player);
      setLoading(false);
      setPlaying(false);
    } else player.pause();
  }
  function play() {
    const player = activePlayer.current.current!;
    if (!current || autoPlayOnLoad.current || !player.paused) return;
    if (!player.src || player.error) void start(queue, index);
    else {
      const token = playback.current;
      void player.play().catch(() => {
        if (token === playback.current && player.paused)
          setMessage("No se pudo reanudar la pista.");
      });
    }
  }
  function selectTrack(items: Track[], position: number) {
    const track = items[position];
    if (!track || autoPlayOnLoad.current === track.id) return;
    if (
      current?.id === track.id &&
      (playing || (index === position && sameQueue))
    )
      toggle();
    else void start(items, position);
  }
  function toggle() {
    if (autoPlayOnLoad.current || !activePlayer.current.current?.paused)
      pause();
    else play();
  }
  const handleShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (
      eq.panel ||
      identifying ||
      management ||
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    if (event.ctrlKey && event.key.toLowerCase() === "k") {
      event.preventDefault();
      searchInput.current?.focus();
      return;
    }
    if (event.ctrlKey || event.key !== " " || !current) return;
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable ||
        target.closest(
          "input, textarea, select, button, a[href], summary, [role=button], [role=textbox], [role=slider]",
        ))
    )
      return;
    event.preventDefault();
    if (!event.repeat) toggle();
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleShortcut(event);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  const trayAction = useEffectEvent(
    (action: "toggle" | "next" | "previous") => {
      if (action === "toggle") toggle();
      else move(action === "next" ? 1 : -1);
    },
  );
  useEffect(() => window.runtime.onTray(trayAction), []);
  useEffect(() => {
    window.runtime.trayState(
      current?.title ?? "",
      current?.channel ?? "",
      playing,
    );
  }, [current, playing]);
  useEffect(() => {
    native?.syncQueue(queue, index, repeat, autoplay);
  }, [queue, index, repeat, autoplay]);
  useMediaSession(
    current,
    playing,
    {
      seekto: (seconds) => {
        const player = activePlayer.current.current!;
        if (Number.isFinite(player.duration) && Number.isFinite(seconds))
          player.currentTime = Math.max(0, Math.min(seconds, player.duration));
      },
      play,
      pause,
      nexttrack: () => move(1),
      previoustrack: () => move(-1),
    },
    !mobile,
  );
  const nativeEvent = useEffectEvent((event: Event) => {
    if (!native) return;
    switch (event.type) {
      case "nativetransition": {
        const detail = (event as CustomEvent<NativeTransitionDetail>).detail;
        playback.current++;
        autoPlayOnLoad.current = null;
        window.runtime.cancelPlay();
        window.runtime.cancelPrepare();
        cancelPreparation();
        listened.current = 0;
        lastTime.current = 0;
        setElapsed(0);
        setMessage("");
        setRetryPlayback(false);
        setRepeat(detail.repeat);
        recent.current = [
          ...recent.current.filter((id) => id !== detail.id),
          detail.id,
        ].slice(-50);
        if (detail.appendedTrack) {
          const added = detail.appendedTrack;
          original.current = [...original.current, added];
          setQueue((prev) => {
            if (prev.some((item) => item.id === added.id)) return prev;
            return [...prev, added];
          });
          setIndex(detail.index);
          setDuration(added.duration ?? 0);
        } else {
          setIndex(detail.index);
          const nextTrack = queue[detail.index];
          if (nextTrack) setDuration(nextTrack.duration ?? 0);
        }
        setLoading(!!detail.loading);
        if (!detail.loading) setPlaying(true);
        break;
      }
      case "playing":
        setLoading(false);
        setRetryPlayback(false);
        setPlaying(true);
        if (native.duration) setDuration(Math.ceil(native.duration));
        if (current && lastPlayed.current !== playback.current) {
          lastPlayed.current = playback.current;
          dashboard.remember(current);
        }
        break;
      case "pause":
        setPlaying(false);
        break;
      case "timeupdate":
        recordTime(native);
        break;
      case "ended":
        setLoading(false);
        setPlaying(false);
        if (!queue.length) void finish(native);
        break;
      case "onNext":
        move(1);
        break;
      case "onPrevious":
        move(-1);
        break;
      case "error":
        setLoading(false);
        setPlaying(false);
        setRetryPlayback(true);
        setMessage("No se pudo reproducir el audio.");
        break;
    }
  });
  useEffect(() => {
    if (!native) return;
    const events = [
      "nativetransition",
      "playing",
      "pause",
      "timeupdate",
      "ended",
      "onNext",
      "onPrevious",
      "error",
    ];
    const listener = (event: Event) => nativeEvent(event);
    for (const name of events) native.addEventListener(name, listener);
    return () => {
      for (const name of events) native.removeEventListener(name, listener);
    };
  }, []);
  const [history, setHistory] = useState<
    {
      query: string;
      mode: SearchMode;
      active: number | null;
      panel: typeof panel;
      result: typeof result;
      home: boolean;
      category: string;
      collection: Track[] | null;
      viewingFavorites: boolean;
    }[]
  >([]);
  const [cursor, setCursor] = useState(0);
  const [home, setHome] = useState(true);
  const lastPlayed = useRef<number | null>(null);

  const [category, setCategory] = useState("Todo");

  const [rightView, setRightView] = useState<"now" | "lyrics" | "queue">("now");
  const [rightOpen, setRightOpen] = useState(true);
  const [drawer, setDrawer] = useState<"left" | "right" | null>(null);
  const favoriteIds = useMemo(
    () => new Set(favorites.map((item) => item.id)),
    [favorites],
  );
  const favorite = !!current && favoriteIds.has(current.id);
  async function toggleTrackFavorite(track: Track) {
    const isLiked = favoriteIds.has(track.id);
    const nextEnabled = !isLiked;
    setFavorites((prev) =>
      nextEnabled
        ? prev.some((item) => item.id === track.id)
          ? prev
          : [...prev, track]
        : prev.filter((item) => item.id !== track.id),
    );
    try {
      await cloud.favorite(track, nextEnabled);
      await refresh();
      showToast(
        nextEnabled ? "Agregada a Tus Me Gusta" : "Quitada de Tus Me Gusta",
      );
    } catch {
      await refresh();
      setMessage("No se pudo guardar el favorito.");
    }
  }
  async function toggleFavorite() {
    if (!current) return;
    await toggleTrackFavorite(current);
  }
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const update = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  function toggleFullscreen() {
    void (
      document.fullscreenElement
        ? document.exitFullscreen()
        : document.documentElement.requestFullscreen()
    ).catch(() => setMessage("No se pudo cambiar a pantalla completa."));
  }
  function revealRight(view: typeof rightView) {
    const nextView = expanded && rightView === view ? "now" : view;
    setRightView(nextView);
    setRightOpen(true);
    setDrawer(window.innerWidth < 1120 && !expanded ? "right" : null);
  }
  function changePage() {
    setHistory([
      ...history.slice(0, cursor),
      {
        query,
        mode,
        active,
        panel,
        result,
        home,
        collection,
        category,
        viewingFavorites,
      },
    ]);
    setCursor(cursor + 1);
    setDrawer(null);
    setMobileLibraryOpen(false);
  }
  function navigate(offset: number) {
    const to = cursor + offset;
    if (to < 0 || to > history.length) return;
    const snapshots = history.slice();
    snapshots[cursor] = {
      query,
      mode,
      active,
      panel,
      result,
      home,
      collection,
      category,
      viewingFavorites,
    };
    const next = snapshots[to];
    if (!next) return;
    edit(next.query);
    setActive(next.active);
    setPanel(next.panel);
    setMode(next.mode);
    setResult(next.result);
    setHome(next.home);
    setCategory(next.category);
    setCollection(next.collection);
    setViewingFavorites(next.viewingFavorites);
    setHistory(snapshots);
    setCursor(to);
    setDrawer(null);
    setMobileLibraryOpen(false);
  }
  function openHome() {
    changePage();
    edit("");
    setHome(true);
    setCategory("Todo");
  }
  function openPanel(value: "import" | "new") {
    changePage();
    edit("");
    setPanel(value);
    setName("");
    setLink("");
  }
  function selectCategory(value: string) {
    if (value === "Podcasts") {
      changePage();
      edit("podcasts");
      setCategory("Podcasts");
      setMode("all");
      void search("all", "podcasts");
    } else setCategory(value);
  }
  const savedTracks = useMemo(
    () => [
      ...new Map(
        [
          ...favorites,
          ...library,
          ...lists.flatMap((item) =>
            item.entries.flatMap((entry) =>
              entry.id !== null
                ? [entry]
                : entry.match?.selected
                  ? [entry.match.selected]
                  : [],
            ),
          ),
        ].map((item) => [item.id, item]),
      ).values(),
    ],
    [library, lists, favorites],
  );
  const homeView =
    !admin &&
    home &&
    !panel &&
    !result &&
    !pending &&
    !list &&
    !collection &&
    !viewingFavorites;
  const dashboard = useHome(homeView, favorites, profile.id);
  const discovery = dashboard.recommendations;
  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? "Buenos días" : hour < 19 ? "Buenas tardes" : "Buenas noches";
  const related = useMemo(
    () =>
      current
        ? [
            ...new Map(
              [...savedTracks, ...discovery, ...queue]
                .filter(
                  (item) =>
                    item.id !== current.id && item.channel === current.channel,
                )
                .map((item) => [item.id, item]),
            ).values(),
          ]
        : [],
    [current, savedTracks, discovery, queue],
  );

  const versionDialog = useRef<HTMLDialogElement>(null);
  const selectedEntry = picker === null ? undefined : visible[picker];
  const options = selectedEntry?.id === null ? selectedEntry.match : undefined;
  useEffect(() => {
    const dialog = versionDialog.current;
    if (options && !dialog?.open) dialog?.showModal();
    if (!options && dialog?.open) dialog.close();
  }, [options]);
  function openCollection(items: Track[]) {
    changePage();
    edit("");
    setCollection(items);
  }
  function openFavorites() {
    changePage();
    edit("");
    setViewingFavorites(true);
  }
  function browse(term: string) {
    changePage();
    edit(term);
    void search("songs", term);
  }
  function downloadControl(track: Track, footer = false) {
    const saved = library.some((item) => item.id === track.id);
    const busy = saving.includes(track.id);
    const pct = downloadPct[track.id];
    const canDeleteOffline = mobile && saved && !!window.runtime.deleteDownload;
    const label = saved
      ? canDeleteOffline
        ? "Descargado (toca para eliminar descarga offline)"
        : "Descargado"
      : busy
        ? pct !== undefined && pct > 0
          ? "Descargando… " + pct + "%"
          : "Guardando…"
        : footer
          ? "Descargar pista actual"
          : "Descargar " + track.title;
    return (
      <button
        className={"icon download" + (saved ? " saved" : "")}
        disabled={(!canDeleteOffline && saved) || busy}
        aria-label={label}
        title={label}
        onClick={() =>
          void (canDeleteOffline ? removeSaved(track) : save(track))
        }
      >
        {saved ? (
          <Check />
        ) : busy ? (
          <>
            <LoaderCircle className="spin" />
            {mobile && pct !== undefined && pct > 0 && (
              <span className="download-pct">{pct}%</span>
            )}
          </>
        ) : (
          <Download />
        )}
      </button>
    );
  }
  return (
    <div
      className={
        "desktop" +
        (rightOpen ? "" : " no-right") +
        (drawer ? " show-" + drawer : "") +
        (mobile && mobileLibraryOpen ? " mobile-library-view" : "") +
        (expanded ? " expanded" : "")
      }
    >
      <header className="topbar">
        <div className="nav-buttons">
          <IconButton
            label="Atrás"
            disabled={cursor === 0}
            onClick={() => navigate(-1)}
          >
            <ChevronLeft />
          </IconButton>
          <IconButton
            label="Adelante"
            disabled={cursor >= history.length}
            onClick={() => navigate(1)}
          >
            <ChevronRight />
          </IconButton>
          <button className="brand" onClick={openHome}>
            <img className="brand-logo" src={simpleLogo} alt="" />
            <h1>Hiro Music</h1>
          </button>
          <button
            className="icon mobile-library"
            aria-label="Abrir biblioteca"
            onClick={() => setDrawer("left")}
          >
            <Library />
          </button>
        </div>
        <form
          className="field main-search"
          onSubmit={(e) => {
            e.preventDefault();
            if (query.trim()) {
              if (!result && !pending) {
                setHistory([
                  ...history.slice(0, cursor),
                  {
                    query: "",
                    mode: "songs",
                    active: null,
                    panel: null,
                    home: true,
                    result: null,
                    collection: null,
                    category: "Todo",
                    viewingFavorites: false,
                  },
                ]);
                setCursor(cursor + 1);
              }
              void search();
            }
          }}
        >
          <button aria-label="Buscar" disabled={pending || !query.trim()}>
            <Search />
          </button>
          <input
            ref={searchInput}
            aria-keyshortcuts="Control+K"
            aria-label="Buscar en YouTube"
            placeholder="¿Qué quieres escuchar?"
            value={query}
            maxLength={200}
            onChange={(e) => edit(e.target.value)}
          />
          {query ? (
            <button
              type="button"
              aria-label="Borrar búsqueda"
              onClick={openHome}
            >
              <X />
            </button>
          ) : (
            <kbd>Ctrl K</kbd>
          )}
        </form>
        <div className="header-actions">
          <IconButton
            label="Identificar canción"
            onClick={() => setIdentifying(true)}
          >
            <Waves />
          </IconButton>
          <button
            className="profile-access"
            onClick={() => setEditingProfile(true)}
            aria-label="Mi perfil"
          >
            {picture(profile.avatar_url) && (
              <img
                src={picture(profile.avatar_url)}
                referrerPolicy="no-referrer"
                alt=""
              />
            )}
            <span>{profile.display_name || profile.email}</span>
          </button>
          <UserControls
            openProfile={() => setEditingProfile(true)}
            updater={updater}
            message={message}
            downloads={library.length}
            busy={busyList || saving.length > 0}
            openLibrary={() => {
              changePage();
              edit("");
            }}
            toggleRight={() => {
              setRightView("now");
              if (window.innerWidth < 1120)
                setDrawer(drawer === "right" ? null : "right");
              else {
                setDrawer(null);
                setRightOpen(!rightOpen);
              }
            }}
          />
        </div>
      </header>
      {editingProfile && (
        <ProfileEditor
          profile={profile}
          refresh={refreshProfile}
          updater={updater}
          close={() => setEditingProfile(false)}
        />
      )}
      <UpdateModal updater={updater} />
      {management && (
        <PlaylistDialog
          {...management}
          cloud={cloud}
          favorites={favorites}
          close={() => setManagement(null)}
          changed={(text) => {
            if (management.action === "remove" && active === management.list.id)
              openHome();
            setMessage(text);
            void refresh();
          }}
        />
      )}
      {identifying && (
        <Identify
          close={() => setIdentifying(false)}
          lists={lists}
          add={async (list, items) => {
            const count = await cloud.add(list, items);
            await refresh();
            return count;
          }}
          browse={browse}
          play={(track) => void start([track], 0)}
          create={() => openPanel("new")}
        />
      )}
      {drawer && (
        <button
          className="backdrop"
          aria-label="Cerrar panel lateral"
          onClick={() => setDrawer(null)}
        />
      )}
      <Sidebar
        lists={lists}
        downloads={library}
        favorites={favorites}
        tracks={savedTracks}
        active={active}
        onLibrary={() => {
          changePage();
          edit("");
        }}
        onFavorites={openFavorites}
        onList={(id) => {
          changePage();
          edit("");
          setActive(id);
        }}
        onAdmin={
          profile.role === "admin"
            ? () => {
                changePage();
                edit("");
                setAdmin(true);
              }
            : undefined
        }
        onManage={(list, action) => {
          setMobileLibraryOpen(false);
          setManagement({ list, action });
        }}
        onCreate={() => openPanel("new")}
        onImport={() => openPanel("import")}
        onTrack={openCollection}
        close={() => {
          setDrawer(null);
          setMobileLibraryOpen(false);
        }}
      />
      {!(mobile && mobileLibraryOpen) && (
        <main className="panel center-pane">
          <div
            className="chips content-tabs"
            role="group"
            aria-label="Contenido"
          >
            {["Todo", "Música", "Podcasts"].map((label) => (
              <button
                key={label}
                className="pill"
                aria-pressed={category === label}
                onClick={() => {
                  if (label !== "Podcasts" && !homeView) openHome();
                  selectCategory(label);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {homeView && (
            <div className="home-scroll">
              {message && <p role="alert">{message}</p>}
              <div className="home-head">
                <h2 className="greeting">{greeting}</h2>
                {mobile && (
                  <button className="pill" onClick={() => setIdentifying(true)}>
                    <Waves />
                    Identificar
                  </button>
                )}
              </div>
              <Shelf
                title="Escuchado recientemente"
                quick
                items={dashboard.recent}
                onTrack={start}
                hover={hover}
              />
              {!dashboard.recent.length && (
                <div className="empty">
                  <img className="full-logo" src={fullLogo} alt="Hiro Music" />
                  <h2>Tu música</h2>
                  <p>Busca una canción o importa una playlist.</p>
                  <button
                    className="pill accent"
                    onClick={() => searchInput.current?.focus()}
                  >
                    Buscar música
                  </button>
                  <button className="pill" onClick={() => setIdentifying(true)}>
                    <Waves />
                    Identificar canción
                  </button>
                  <button className="pill" onClick={() => openPanel("import")}>
                    Importar playlist
                  </button>
                </div>
              )}
              <Shelf
                title="Recomendado para ti"
                items={dashboard.recommendations}
                refresh={dashboard.refresh}
                busy={dashboard.busy}
                onTrack={start}
                hover={hover}
              />
              {dashboard.hasSeeds && !dashboard.recommendations.length && (
                <p role="status">
                  {dashboard.busy
                    ? "Buscando recomendaciones…"
                    : dashboard.failed
                      ? "No se pudieron cargar las recomendaciones."
                      : "No hay sugerencias nuevas."}
                  {!dashboard.busy && (
                    <button className="soft" onClick={dashboard.refresh}>
                      Actualizar recomendaciones
                    </button>
                  )}
                </p>
              )}
              {category === "Todo" && (
                <div className="shelf">
                  <div className="panel-head">
                    <h2>Explora mixes</h2>
                  </div>
                  <div className="mix-row">
                    {[
                      "Pop latino",
                      "Rock",
                      "Electrónica",
                      "Jazz",
                      "Indie",
                      "Hip hop",
                    ].map((genre) => (
                      <button
                        className="pill"
                        key={genre}
                        onClick={() => browse(genre + " mix")}
                      >
                        <AudioLines />
                        {genre}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {savedTracks.length > 0 && (
                <Shelf
                  title="De tu biblioteca"
                  items={savedTracks.slice(0, 24)}
                  onTrack={start}
                  hover={hover}
                />
              )}
            </div>
          )}
          {admin && profile.role === "admin" && <Admin user={profile} />}
          {!admin && !homeView && (
            <>
              {(query || result || pending) && (
                <div
                  className="chips modes"
                  role="group"
                  aria-label="Tipo de búsqueda"
                >
                  {(["songs", "all"] as const).map((value) => (
                    <button
                      key={value}
                      className="pill"
                      aria-pressed={mode === value}
                      onClick={() => {
                        if (value !== mode) {
                          setMode(value);
                          void search(value);
                        }
                      }}
                    >
                      {value === "songs" ? "Canciones" : "Todo / Videos"}
                    </button>
                  ))}
                </div>
              )}
              <div className="view-title">
                {list?.cover && (
                  <span className="mini">
                    <img
                      src={list.cover}
                      width={44}
                      height={44}
                      decoding="async"
                      alt="Portada de playlist"
                    />
                  </span>
                )}
                <h2>
                  {panel === "new"
                    ? "Nueva playlist"
                    : panel === "import"
                      ? "Importar playlist"
                      : result || pending
                        ? "YouTube"
                        : (list?.name ??
                          (viewingFavorites
                            ? "Tus Me Gusta"
                            : collection
                              ? "Tu selección"
                              : "Descargas"))}
                </h2>
                <span role="status">
                  {panel
                    ? ""
                    : pending
                      ? "Buscando…"
                      : result
                        ? "entries" in result
                          ? result.entries.length + " resultados"
                          : "Error de búsqueda"
                        : visible.length +
                          (visible.length === 1 ? " canción" : " canciones")}
                </span>
              </div>
              <section
                ref={scroll}
                aria-label="Canciones"
                className="track-scroll"
              >
                {result && "error" in result && (
                  <p role="alert">{result.error}</p>
                )}
                {message && <p role="alert">{message}</p>}
                {panel && (
                  <form
                    className="playlist-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void submitList();
                    }}
                  >
                    {panel === "import" && (
                      <>
                        <input
                          aria-label="Enlace de playlist"
                          required
                          placeholder="Enlace de YouTube, Spotify o código de Hiro Music"
                          value={link}
                          onChange={(e) => {
                            previewRequest.current++;
                            setShared(null);
                            setLink(e.target.value);
                          }}
                          disabled={busyList}
                        />
                        {shareCode(link) && !shared && (
                          <button
                            className="pill"
                            type="button"
                            onClick={() => void preview(link)}
                          >
                            Ver playlist
                          </button>
                        )}
                        {shared && (
                          <div>
                            <h3>{shared.name}</h3>
                            {shared.items.slice(0, 100).map((track, i) => (
                              <p key={i}>
                                {track.title} · {track.channel}
                              </p>
                            ))}
                          </div>
                        )}
                        {link.includes("spotify.com") && (
                          <p>
                            Usa el enlace de una playlist pública de Spotify.
                          </p>
                        )}
                      </>
                    )}
                    <input
                      aria-label="Nombre de playlist"
                      placeholder={
                        panel === "new"
                          ? "Nombre de playlist"
                          : "Nombre opcional"
                      }
                      maxLength={100}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required={panel === "new"}
                      disabled={busyList}
                    />
                    <button className="pill accent" disabled={busyList}>
                      {busyList && <LoaderCircle className="spin" />}
                      {busyList
                        ? "Importando…"
                        : panel === "new"
                          ? "Crear"
                          : "Importar"}
                    </button>
                  </form>
                )}
                {!panel && list?.cloudId && (
                  <div className="chips">
                    <button
                      className="pill"
                      role="switch"
                      aria-checked={!!list.public}
                      onClick={async () => {
                        try {
                          await cloud.visibility(list, !list.public);
                          await refresh();
                        } catch {
                          setMessage("No se pudo cambiar la privacidad.");
                        }
                      }}
                    >
                      {list.public ? "Pública" : "Privada"}
                    </button>
                    <button
                      className="pill"
                      disabled={!list.public || !list.code}
                      onClick={async () => {
                        try {
                          await window.runtime.copyPlaylist(list.code!);
                          setMessage("Enlace copiado.");
                        } catch {
                          setMessage("No se pudo copiar el enlace.");
                        }
                      }}
                    >
                      Compartir playlist
                    </button>
                  </div>
                )}
                {!panel && list?.id === limited && (
                  <p role="status" className="secondary">
                    En modo respaldo solo se pudieron cargar las primeras 100
                    canciones.
                  </p>
                )}
                {!panel && list?.source === "spotify" && (
                  <div className="match-status">
                    <button
                      className="soft"
                      onClick={() => void window.runtime.openList(list.id)}
                    >
                      Abrir en Spotify
                    </button>{" "}
                    · {playable.length} de {visible.length} asociadas ·{" "}
                    <button
                      className="soft"
                      onClick={() =>
                        void window.runtime.matchList(list.id, true)
                      }
                    >
                      Volver a buscar
                    </button>
                  </div>
                )}
                {!panel &&
                  !pending &&
                  !visible.length &&
                  !(result && "error" in result) && (
                    <p>
                      {result
                        ? mobile && mode === "songs"
                          ? "No hay versiones de estudio en estos resultados. Prueba Todo / Videos."
                          : "Sin coincidencias"
                        : list
                          ? "Busca una canción y usa «Agregar a playlist» para añadirla."
                          : viewingFavorites
                            ? "Aún no tienes canciones en Tus Me Gusta."
                            : collection
                              ? "No hay canciones en esta selección."
                              : "Descarga una pista para escucharla sin conexión."}
                    </p>
                  )}
                {!panel && !pending && !(result && "error" in result) && (
                  <Rows
                    count={visible.length}
                    height={list?.source === "spotify" ? 92 : 60}
                    render={(i) => {
                      const entry = visible[i];
                      const video = tracks[i];
                      const position = positions[i];
                      const selected = video && current?.id === video.id;
                      const rowLiked = !!video && favoriteIds.has(video.id);
                      return (
                        <div
                          className="track-row"
                          key={i}
                          onContextMenu={(e) => {
                            if (!video) return;
                            e.preventDefault();
                            setTrackMenu({
                              track: video,
                              x: e.clientX,
                              y: e.clientY,
                              inFavoritesView: viewingFavorites,
                              playlist: list,
                            });
                          }}
                          onTouchStart={(e) => {
                            if (!mobile || !video) return;
                            const touch = e.touches[0];
                            if (!touch) return;
                            longPressOrigin.current = {
                              x: touch.clientX,
                              y: touch.clientY,
                            };
                            window.clearTimeout(longPressTimer.current);
                            longPressTimer.current = window.setTimeout(() => {
                              suppressNextClickId.current = video.id;
                              setTrackMenu({
                                track: video,
                                inFavoritesView: viewingFavorites,
                                playlist: list,
                              });
                            }, 480);
                          }}
                          onTouchMove={(e) => {
                            if (!longPressOrigin.current) return;
                            const touch = e.touches[0];
                            if (!touch) return;
                            if (
                              Math.hypot(
                                touch.clientX - longPressOrigin.current.x,
                                touch.clientY - longPressOrigin.current.y,
                              ) > 10
                            ) {
                              window.clearTimeout(longPressTimer.current);
                              longPressOrigin.current = null;
                            }
                          }}
                          onTouchEnd={() => {
                            window.clearTimeout(longPressTimer.current);
                            longPressOrigin.current = null;
                          }}
                          onTouchCancel={() => {
                            window.clearTimeout(longPressTimer.current);
                            longPressOrigin.current = null;
                          }}
                        >
                          <button
                            disabled={!video}
                            className="track-button"
                            aria-pressed={!!selected}
                            onMouseEnter={() => hover(video?.id)}
                            onMouseLeave={() => hover()}
                            onClick={() => {
                              if (
                                video &&
                                suppressNextClickId.current === video.id
                              ) {
                                suppressNextClickId.current = null;
                                return;
                              }
                              selectTrack(playable, position);
                            }}
                          >
                            <Artwork track={video} />
                            <span className="grow">
                              {entry.title}
                              <small>
                                {entry.channel}
                                {entry.id === null &&
                                  video &&
                                  " · " + video.channel}
                                {video &&
                                  "category" in video &&
                                  video.category === "video" &&
                                  " · Video"}
                              </small>
                            </span>
                            <span className="time">
                              {video?.duration
                                ? time(video.duration)
                                : entry.id === null
                                  ? time(entry.durationMs / 1000)
                                  : "—"}
                            </span>
                            {video &&
                              (selected && loading ? (
                                <LoaderCircle className="spin" />
                              ) : selected && playing ? (
                                <Pause />
                              ) : (
                                <Play />
                              ))}
                          </button>
                          {video && (
                            <button
                              type="button"
                              className={
                                "icon row-favorite" + (rowLiked ? " liked" : "")
                              }
                              aria-pressed={rowLiked}
                              aria-label={
                                rowLiked
                                  ? "Quitar de Tus Me Gusta " + video.title
                                  : "Me gusta " + video.title
                              }
                              title={
                                rowLiked
                                  ? "Quitar de Tus Me Gusta"
                                  : "Añadir a Tus Me Gusta"
                              }
                              onClick={() => void toggleTrackFavorite(video)}
                            >
                              <Heart />
                            </button>
                          )}
                          {video && downloadControl(video)}
                          {video && (
                            <button
                              type="button"
                              className="icon row-more"
                              aria-label={"Opciones de " + video.title}
                              title="Más opciones"
                              onClick={(e) => {
                                const rect =
                                  e.currentTarget.getBoundingClientRect();
                                setTrackMenu({
                                  track: video,
                                  x: rect.left,
                                  y: rect.bottom + 4,
                                  inFavoritesView: viewingFavorites,
                                  playlist: list,
                                });
                              }}
                            >
                              <MoreHorizontal />
                            </button>
                          )}
                          {entry.id === null && (
                            <div className="versions">{versions(entry, i)}</div>
                          )}
                        </div>
                      );
                    }}
                  />
                )}
              </section>
            </>
          )}
        </main>
      )}
      {(rightOpen || drawer === "right") && (
        <NowPlaying
          track={current}
          player={activePlayer.current.current}
          related={related}
          hover={hover}
          onRelated={(position) => void start(related, position)}
          queue={queue}
          index={index}
          onMove={(position) => void start(queue, position)}
          close={() => {
            if (expanded) {
              setRightView("now");
              setExpanded(false);
            } else setRightOpen(false);
            setDrawer(null);
          }}
          view={rightView}
          onView={revealRight}
        />
      )}
      <dialog
        className="version-dialog"
        ref={versionDialog}
        aria-labelledby="version-title"
        onClose={() => setPicker(null)}
      >
        {options && picker !== null && (
          <>
            <div className="panel-head">
              <h2 id="version-title">
                {options.selected ? "Cambiar versión" : "Elegir versión"}
              </h2>
              <IconButton
                label="Cerrar versiones"
                onClick={() => setPicker(null)}
              >
                <X />
              </IconButton>
            </div>
            <p>
              {selectedEntry?.title} · {selectedEntry?.channel}
            </p>
            <div className="version-options">
              {options.options.map((option) => (
                <button
                  key={option.id}
                  className="version-item"
                  aria-pressed={option.id === options.selected?.id}
                  onClick={() => void choose(picker, option.id)}
                >
                  {option.title} · {option.channel} ·{" "}
                  {time(option.duration ?? 0)}
                  <small>{option.id}</small>
                </button>
              ))}
            </div>
            {message && <p role="alert">{message}</p>}
          </>
        )}
      </dialog>
      {eq.panel}
      {trackMenu && (
        <TrackContextMenu
          state={trackMenu}
          mobile={mobile}
          liked={favoriteIds.has(trackMenu.track.id)}
          downloaded={library.some((item) => item.id === trackMenu.track.id)}
          downloading={saving.includes(trackMenu.track.id)}
          canDeleteDownload={mobile && !!window.runtime.deleteDownload}
          close={() => setTrackMenu(null)}
          onToggleFavorite={(t) => void toggleTrackFavorite(t)}
          onRemoveFromPlaylist={(pl, t) => void removeTrackFromPlaylist(pl, t)}
          onAddToPlaylist={(t) => setPlaylistTarget(t)}
          onAddToQueue={addTrackToQueue}
          onDownload={(t) => void save(t)}
          onDeleteDownload={(t) => void removeSaved(t)}
        />
      )}
      {playlistTarget && (
        <AddToPlaylistModal
          track={playlistTarget}
          playlists={localLists}
          close={() => setPlaylistTarget(null)}
          onSelectPlaylist={addTrack}
          onCreatePlaylist={createPlaylistWithTrack}
        />
      )}
      {toast && (
        <div role="status" className="hiro-toast">
          {toast}
        </div>
      )}
      {mobile && message && (
        <div role="status" className="mobile-notice">
          {message}
          {current && retryPlayback && (
            <button
              className="pill"
              onClick={() => {
                setMessage("");
                setRetryPlayback(false);
                void start(queue, index);
              }}
            >
              Reintentar
            </button>
          )}
          <button
            className="icon"
            aria-label="Cerrar aviso"
            onClick={() => {
              setMessage("");
              setRetryPlayback(false);
            }}
          >
            <X />
          </button>
        </div>
      )}
      <footer className="player">
        {!mobile &&
          [first, second].map((ref, slot) => (
            <audio
              key={slot}
              ref={ref}
              preload="auto"
              crossOrigin="anonymous"
              onPlaying={(e) => {
                if (
                  e.currentTarget === activePlayer.current.current &&
                  !e.currentTarget.paused
                ) {
                  setPlaying(true);
                  if (current && lastPlayed.current !== playback.current) {
                    lastPlayed.current = playback.current;
                    dashboard.remember(current);
                  }
                }
              }}
              onPause={(e) => {
                if (
                  e.currentTarget === activePlayer.current.current &&
                  e.currentTarget.paused
                )
                  setPlaying(false);
              }}
              onSeeking={(e) => {
                if (e.currentTarget !== activePlayer.current.current) return;
                lastTime.current = e.currentTarget.currentTime;
                if (
                  e.currentTarget.duration - e.currentTarget.currentTime >
                  prefetchSeconds
                )
                  cancelPreparation();
              }}
              onTimeUpdate={(e) => recordTime(e.currentTarget)}
              onLoadedMetadata={(e) => {
                if (
                  e.currentTarget === activePlayer.current.current &&
                  Number.isFinite(e.currentTarget.duration)
                )
                  setDuration(Math.ceil(e.currentTarget.duration));
              }}
              onEnded={(e) => void finish(e.currentTarget)}
              onError={(e) => {
                if (
                  e.currentTarget === activePlayer.current.current &&
                  !loading
                )
                  setMessage(
                    "Se interrumpió el audio. Pulsa Reproducir para volver a intentarlo.",
                  );
              }}
            />
          ))}
        <div
          className="playing-info"
          onContextMenu={(e) => {
            if (!current) return;
            e.preventDefault();
            setTrackMenu({
              track: current,
              x: e.clientX,
              y: e.clientY,
              inFavoritesView: false,
            });
          }}
        >
          {mobile && (
            <button
              className="expand-player"
              aria-label={
                expanded ? "Cerrar reproductor" : "Reproduciendo ahora"
              }
              onClick={() => {
                setExpanded(!expanded);
                setDrawer(null);
                setRightView("now");
                setRightOpen(true);
              }}
            />
          )}
          <Artwork track={current} />
          <div className="song-text">
            <strong>{current?.title ?? "Elige una pista"}</strong>
            <small>{loading ? "Cargando…" : current?.channel}</small>
          </div>
          <IconButton
            label={favorite ? "Quitar de favoritos" : "Añadir a favoritos"}
            pressed={favorite}
            onClick={toggleFavorite}
            disabled={!current}
          >
            <Heart />
          </IconButton>
          {current && (
            <IconButton
              label="Opciones de la canción actual"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setTrackMenu({
                  track: current,
                  x: rect.left,
                  y: rect.top - 12,
                  inFavoritesView: false,
                });
              }}
            >
              <MoreHorizontal />
            </IconButton>
          )}
        </div>
        <div className="transport">
          <div className="controls">
            <IconButton
              label="Aleatorio"
              pressed={shuffle}
              disabled={!current}
              onClick={toggleShuffle}
            >
              <Shuffle />
            </IconButton>
            <IconButton
              label="Anterior"
              disabled={!current}
              onClick={() => move(-1)}
            >
              <SkipBack />
            </IconButton>
            <button
              className="play-button"
              aria-busy={loading}
              disabled={!current}
              aria-label={
                loading ? "Cancelar" : playing ? "Pausar" : "Reproducir"
              }
              onClick={toggle}
            >
              {loading ? (
                <LoaderCircle className="spin" />
              ) : playing ? (
                <Pause />
              ) : (
                <Play />
              )}
            </button>
            <IconButton
              label="Siguiente"
              disabled={!current}
              onClick={() => move(1)}
            >
              <SkipForward />
            </IconButton>
            <button
              className="icon repeat"
              aria-label={
                "Repetir: " +
                {
                  off: "desactivado",
                  repeat_playlist: "playlist",
                  repeat_once: "una vez",
                  repeat_infinite: "infinito",
                }[repeat]
              }
              title={
                "Repetir: " +
                {
                  off: "desactivado",
                  repeat_playlist: "playlist",
                  repeat_once: "una vez",
                  repeat_infinite: "infinito",
                }[repeat]
              }
              aria-pressed={repeat !== "off"}
              onClick={cycleRepeat}
            >
              {repeat === "repeat_once" ? <Repeat1 /> : <Repeat />}
              {repeat === "repeat_infinite" && <span>∞</span>}
            </button>
          </div>
          <div className="timeline">
            <span>{time(elapsed)}</span>
            <input
              type="range"
              aria-label="Progreso"
              disabled={!duration || !activePlayer.current.current?.readyState}
              max={duration}
              value={elapsed}
              style={
                {
                  "--fill":
                    (duration ? Math.min(100, (elapsed * 100) / duration) : 0) +
                    "%",
                } as CSSProperties
              }
              onChange={(e) => {
                activePlayer.current.current!.currentTime = +e.target.value;
                setElapsed(+e.target.value);
              }}
            />
            <span>{time(duration)}</span>
          </div>
        </div>
        <div className="tools">
          {mobile && (
            <>
              <IconButton
                label={favorite ? "Quitar de favoritos" : "Añadir a favoritos"}
                pressed={favorite}
                onClick={toggleFavorite}
                disabled={!current}
              >
                <Heart />
              </IconButton>
              <IconButton
                label="Opciones de la canción actual"
                disabled={!current}
                onClick={() => {
                  if (!current) return;
                  setTrackMenu({
                    track: current,
                    inFavoritesView: false,
                  });
                }}
              >
                <MoreHorizontal />
              </IconButton>
            </>
          )}
          <IconButton
            label="Ecualizador"
            pressed={eq.enabled}
            onClick={eq.open}
          >
            <SlidersVertical />
          </IconButton>
          <IconButton
            label="Autoplay / Radio"
            pressed={autoplay}
            onClick={() => {
              cancelPreparation();
              setAutoplay(!autoplay);
            }}
          >
            <Radio />
          </IconButton>
          <IconButton
            label="Letra"
            onClick={() => revealRight("lyrics")}
            pressed={rightView === "lyrics" && rightOpen}
          >
            <MicVocal />
          </IconButton>
          <IconButton
            label="Cola"
            onClick={() => revealRight("queue")}
            pressed={rightView === "queue" && rightOpen}
          >
            <ListMusic />
          </IconButton>
          {current ? (
            downloadControl(current, true)
          ) : (
            <IconButton
              label="Descargar pista actual"
              disabled
              onClick={() => {}}
            >
              <Download />
            </IconButton>
          )}
          <IconButton
            label={muted || !volume ? "Activar sonido" : "Silenciar"}
            onClick={() => setMuted(!muted)}
          >
            {muted || !volume ? <VolumeX /> : <Volume2 />}
          </IconButton>
          <input
            type="range"
            aria-label="Volumen"
            value={muted ? 0 : volume}
            style={{ "--fill": (muted ? 0 : volume) + "%" } as CSSProperties}
            onChange={(e) => {
              setMuted(false);
              setVolume(+e.target.value);
            }}
          />
          <IconButton
            label={
              fullscreen ? "Salir de pantalla completa" : "Pantalla completa"
            }
            onClick={toggleFullscreen}
          >
            {fullscreen ? <Minimize2 /> : <Maximize2 />}
          </IconButton>
        </div>
      </footer>
      {mobile && (
        <nav className="mobile-tabs" aria-label="Navegación principal">
          <button
            aria-pressed={homeView && !drawer && !mobileLibraryOpen}
            onClick={() => {
              setMobileLibraryOpen(false);
              openHome();
            }}
          >
            <Home />
            Inicio
          </button>
          <button
            aria-pressed={!!query && !drawer && !mobileLibraryOpen}
            onClick={() => {
              setMobileLibraryOpen(false);
              setDrawer(null);
              searchInput.current?.focus();
            }}
          >
            <Search />
            Buscar
          </button>
          <button
            aria-pressed={mobileLibraryOpen || !!list || viewingFavorites}
            onClick={() => {
              setDrawer(null);
              setMobileLibraryOpen(true);
            }}
          >
            <Library />
            Biblioteca
          </button>
          {profile.role === "admin" && (
            <button
              aria-pressed={admin && !drawer && !mobileLibraryOpen}
              onClick={() => {
                setMobileLibraryOpen(false);
                changePage();
                edit("");
                setAdmin(true);
              }}
            >
              <ShieldCheck />
              Administración
            </button>
          )}
        </nav>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Account>
      {(profile, refresh) => (
        <App key={profile.id} profile={profile} refreshProfile={refresh} />
      )}
    </Account>
  </StrictMode>,
);
