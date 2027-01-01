import type { PlayerClock } from "./nativeAudio";
import {
  useState,
  useRef,
  useEffect,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  AudioLines,
  Bell,
  ChevronLeft,
  ChevronRight,
  Download,
  Heart,
  Library,
  ListMusic,
  Music2,
  PanelRight,
  Play,
  Plus,
  Search,
  UserRound,
  X,
} from "lucide-react";
import type { Track } from "../../main/audio";
import type { Playlist } from "../../main/store";
import fullLogo from "../../assets/hiro-logo-full.jpeg";
import { RefreshCw } from "lucide-react";
import { MoreHorizontal } from "lucide-react";
import { Rows } from "./Rows";
import { Lyrics } from "./Lyrics";
import { UpdateCheckSection, type AppUpdaterState } from "./Updater";

export function Artwork({
  track,
  large = false,
}: {
  track?: Track;
  large?: boolean;
}) {
  const url =
    track && "artwork" in track && typeof track.artwork === "string"
      ? track.artwork
      : undefined;
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  return (
    <span className={large ? "artwork large" : "artwork"} aria-hidden>
      {url && !failed ? (
        <img
          loading={large ? "eager" : "lazy"}
          decoding="async"
          width={large ? 320 : 44}
          height={large ? 320 : 44}
          src={url}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : large ? (
        <span className="vinyl">
          <AudioLines />
        </span>
      ) : (
        <Music2 />
      )}
    </span>
  );
}

export function IconButton({
  label,
  children,
  onClick,
  disabled,
  pressed,
}: {
  label: string;
  children: ReactNode;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  pressed?: boolean;
}) {
  return (
    <button
      className="icon"
      aria-label={label}
      title={label}
      disabled={disabled}
      aria-pressed={pressed}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

type LibraryProps = {
  lists: Playlist[];
  downloads: Track[];
  favorites: Track[];
  active: number | null;
  onAdmin?: () => void;
  onLibrary: () => void;
  onList: (id: number) => void;
  onManage: (list: Playlist, action: "edit" | "remove" | "add") => void;
  onCreate: () => void;
  onImport: () => void;
  tracks: Track[];
  onTrack: (tracks: Track[]) => void;
  close: () => void;
};
export function Sidebar({
  lists,
  downloads,
  favorites,
  active,
  onAdmin,
  onLibrary,
  onList,
  onManage,
  onCreate,
  onImport,
  tracks,
  onTrack,
  close,
}: LibraryProps) {
  const [menu, setMenu] = useState<{ id: number; x: number; y: number } | null>(
    null,
  );
  const popover = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const dismiss = (e: PointerEvent) => {
      if (!popover.current?.contains(e.target as Node)) setMenu(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null);
    };
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", esc);
    popover.current?.querySelector("button")?.focus();
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", esc);
    };
  }, [menu]);
  const [filter, setFilter] = useState("Playlists");
  const [query, setQuery] = useState("");
  const matches = (s: string) =>
    s.toLowerCase().includes(query.trim().toLowerCase());
  const groups = new Map<string, Track[]>();
  for (const track of tracks) {
    const label =
      filter === "Artistas"
        ? track.channel
        : "album" in track && typeof track.album === "string"
          ? track.album
          : null;
    if (label && matches(label)) {
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label)?.push(track);
    }
  }
  const filtered = lists.filter((item) => matches(item.name));
  return (
    <aside className="panel library-pane">
      <div className="panel-head">
        <h2>
          <Library />
          Tu biblioteca
        </h2>
        <button
          className="pill create"
          aria-label="Nueva playlist"
          onClick={onCreate}
        >
          <Plus />
          Crear
        </button>
        <button
          className="icon close-pane"
          aria-label="Cerrar biblioteca"
          onClick={close}
        >
          <X />
        </button>
      </div>
      <div className="chips">
        {["Playlists", "Artistas", "Álbumes"].map((label) => (
          <button
            className="pill"
            key={label}
            aria-pressed={filter === label}
            onClick={() => setFilter(label)}
          >
            {label}
          </button>
        ))}
      </div>
      <label className="field inline-search">
        <Search />
        <input
          aria-label="Buscar en tu biblioteca"
          placeholder="Buscar en tu biblioteca"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <IconButton label="Borrar filtro" onClick={() => setQuery("")}>
            <X />
          </IconButton>
        )}
      </label>
      <nav aria-label="Tu biblioteca" className="library-scroll">
        {filter === "Playlists" ? (
          <>
            {matches("Descargas") && (
              <button className="library-row" onClick={onLibrary}>
                <span className="mini">
                  <Download />
                </span>
                <span>
                  Descargas
                  <small>
                    {downloads.length}{" "}
                    {downloads.length === 1 ? "canción" : "canciones"}
                  </small>
                </span>
              </button>
            )}
            {(matches("Favoritos") || matches("Tus Me Gusta")) && (
              <button
                className="library-row"
                onClick={() => onTrack(favorites)}
              >
                <span className="mini">
                  <Heart />
                </span>
                <span>
                  Tus Me Gusta
                  <small>
                    {favorites.length}{" "}
                    {favorites.length === 1 ? "canción" : "canciones"}
                  </small>
                </span>
              </button>
            )}
            {filtered.map((item) => (
              <div
                key={item.id}
                className="playlist-row"
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ id: item.id, x: e.clientX, y: e.clientY });
                }}
              >
                <button
                  aria-pressed={item.id === active}
                  className="library-row"
                  onClick={() => onList(item.id)}
                >
                  <span className="mini">
                    {item.cover ? (
                      <img
                        src={item.cover}
                        loading="lazy"
                        decoding="async"
                        width={44}
                        height={44}
                        alt=""
                      />
                    ) : (
                      <ListMusic />
                    )}
                  </span>
                  <span>
                    {item.name}
                    <small>
                      {item.source === "local"
                        ? "Playlist"
                        : item.source === "spotify"
                          ? "Spotify"
                          : "YouTube"}{" "}
                      · {item.entries.length}{" "}
                      {item.entries.length === 1 ? "pista" : "pistas"}
                    </small>
                  </span>
                </button>
                <IconButton
                  label={"Opciones de " + item.name}
                  pressed={menu?.id === item.id}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setMenu(
                      menu?.id === item.id
                        ? null
                        : {
                            id: item.id,
                            x: rect.left,
                            y: rect.bottom,
                          },
                    );
                  }}
                >
                  <MoreHorizontal />
                </IconButton>
                {menu?.id === item.id && (
                  <div
                    className="popover panel playlist-menu"
                    ref={popover}
                    style={{
                      left: Math.min(menu.x, window.innerWidth - 222),
                      top: Math.min(menu.y, window.innerHeight - 180),
                    }}
                  >
                    {(["edit", "add", "remove"] as const).map((action) => (
                      <button
                        key={action}
                        className="pill"
                        onClick={() => {
                          setMenu(null);
                          onManage(item, action);
                        }}
                      >
                        {
                          {
                            edit: "Editar playlist",
                            add: "Agregar canciones",
                            remove: "Eliminar playlist",
                          }[action]
                        }
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {!filtered.length &&
              query &&
              !matches("Descargas") &&
              !matches("Favoritos") &&
              !matches("Tus Me Gusta") && <p>Sin coincidencias</p>}
          </>
        ) : (
          <>
            {[...groups].map(([name, items]) => (
              <button
                className="library-row"
                key={name}
                onClick={() => onTrack(items)}
              >
                <Artwork track={items[0]} />
                <span>
                  {name}
                  <small>
                    {items.length}{" "}
                    {items.length === 1 ? "canción" : "canciones"}
                  </small>
                </span>
              </button>
            ))}
            {!groups.size && (
              <p>
                {query
                  ? "Sin coincidencias"
                  : filter === "Artistas"
                    ? "Aún no hay artistas en tu biblioteca."
                    : "No hay datos de álbumes en tu biblioteca."}
              </p>
            )}
          </>
        )}
      </nav>
      {onAdmin && (
        <button className="pill" onClick={onAdmin}>
          Administración
        </button>
      )}
      <button className="pill import-link" onClick={onImport}>
        <ListMusic />
        Importar playlist
      </button>
    </aside>
  );
}

export function UserControls({
  message,
  downloads,
  busy,
  openProfile,
  openLibrary,
  toggleRight,
  updater,
}: {
  message: string;
  downloads: number;
  busy: boolean;
  openProfile: () => void;
  openLibrary: () => void;
  toggleRight: () => void;
  updater?: AppUpdaterState;
}) {
  const [menu, setMenu] = useState<"profile" | "alerts" | null>(null);
  const [details, setDetails] = useState(false);
  const [minimize, setMinimize] = useState(true);
  useEffect(() => {
    if (window.runtime.electron)
      void window.runtime.traySettings().then(setMinimize);
  }, []);
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    function outside(event: PointerEvent) {
      if (!container.current?.contains(event.target as Node)) setMenu(null);
    }
    function esc(event: KeyboardEvent) {
      if (event.key === "Escape") setMenu(null);
    }
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", esc);
    };
  }, [menu]);
  return (
    <div className="user-controls" ref={container}>
      <IconButton label="Reproduciendo ahora" onClick={toggleRight}>
        <PanelRight />
      </IconButton>
      <IconButton
        label="Notificaciones"
        pressed={menu === "alerts"}
        onClick={() => setMenu(menu === "alerts" ? null : "alerts")}
      >
        <Bell />
      </IconButton>
      <IconButton
        label="Usuario"
        pressed={menu === "profile"}
        onClick={() => setMenu(menu === "profile" ? null : "profile")}
      >
        <UserRound />
      </IconButton>
      {menu && (
        <div className="popover panel">
          {menu === "alerts" ? (
            <>
              <h3>Notificaciones</h3>
              <p>
                {busy
                  ? "Operación en curso…"
                  : message || "Sin notificaciones nuevas"}
              </p>
              <button
                className="pill"
                onClick={() => {
                  setMenu(null);
                  openLibrary();
                }}
              >
                Descargas · {downloads}
              </button>
            </>
          ) : (
            <>
              <button
                className="pill"
                onClick={() => {
                  setMenu(null);
                  openProfile();
                }}
              >
                Mi perfil
              </button>
              {window.runtime.electron && (
                <>
                  <h3>Ajustes</h3>
                  <label className="tray-setting">
                    <input
                      type="checkbox"
                      role="switch"
                      checked={minimize}
                      onChange={(e) => {
                        void window.runtime
                          .traySettings(e.target.checked)
                          .then(setMinimize);
                      }}
                    />
                    Minimizar a la bandeja del sistema al cerrar
                  </label>
                </>
              )}
              <h3>Acerca de Hiro Music</h3>
              <img className="full-logo" src={fullLogo} alt="Hiro Music" />
              {updater && <UpdateCheckSection updater={updater} compact />}
              <button className="pill" onClick={() => setDetails(!details)}>
                {details ? "Ocultar detalles" : "Ver detalles"}
              </button>
              {details && (
                <p id="versions">
                  {window.runtime.electron &&
                    "Electron " + window.runtime.electron + " · Chromium "}
                  {window.runtime.chromium}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function Shelf({
  title,
  items,
  onTrack,
  hover,
  quick = false,
  refresh,
  busy,
}: {
  title: string;
  items: Track[];
  onTrack: (items: Track[], index: number) => void;
  hover: (id?: string) => void;
  quick?: boolean;
  refresh?: () => void;
  busy?: boolean;
}) {
  const row = useRef<HTMLDivElement>(null);
  if (!items.length) return null;
  return (
    <div className="shelf">
      {quick && (
        <div className="panel-head">
          <h2>{title}</h2>
        </div>
      )}
      {!quick && (
        <div className="panel-head">
          <h2>{title}</h2>
          <div className="controls">
            {refresh && (
              <IconButton
                label="Actualizar recomendaciones"
                onClick={refresh}
                disabled={busy}
              >
                <RefreshCw />
              </IconButton>
            )}
            <IconButton
              label={"Anterior en " + title}
              onClick={() =>
                row.current?.scrollBy({
                  left: -row.current.clientWidth,
                  behavior: "smooth",
                })
              }
            >
              <ChevronLeft />
            </IconButton>
            <IconButton
              label={"Siguiente en " + title}
              onClick={() =>
                row.current?.scrollBy({
                  left: row.current.clientWidth,
                  behavior: "smooth",
                })
              }
            >
              <ChevronRight />
            </IconButton>
          </div>
        </div>
      )}
      <div className={quick ? "quick-grid" : "shelf-row"} ref={row}>
        {items.map((track, i) => (
          <button
            className="card"
            key={track.id + "-" + i}
            onMouseEnter={() => hover(track.id)}
            onMouseLeave={() => hover()}
            onClick={() => onTrack(items, i)}
          >
            <Artwork track={track} />
            <span className="card-label">
              {track.title}
              {!quick && <small>{track.channel}</small>}
            </span>
            <span className="card-play">
              <Play />
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function NowPlaying({
  track,
  player,
  related,
  onRelated,
  hover,
  queue,
  index,
  onMove,
  close,
  view,
  onView,
}: {
  track?: Track;
  player: PlayerClock | null;
  related: Track[];
  onRelated: (index: number) => void;
  hover: (id?: string) => void;
  queue: Track[];
  index: number;
  onMove: (i: number) => void;
  close: () => void;
  view: "now" | "lyrics" | "queue";
  onView: (v: "now" | "lyrics" | "queue") => void;
}) {
  const next = queue.slice(index + 1, index + 4);
  return (
    <aside className="panel now-pane">
      <div className="panel-head">
        <h2>
          {view === "queue"
            ? "Cola"
            : view === "lyrics"
              ? "Letra"
              : "Reproduciendo ahora"}
        </h2>
        <IconButton label="Cerrar panel" onClick={close}>
          <X />
        </IconButton>
      </div>
      <div
        className={view === "lyrics" ? "now-scroll lyrics-view" : "now-scroll"}
      >
        {view === "queue" ? (
          <>
            <Rows
              count={queue.length}
              height={60}
              render={(i) => {
                const item = queue[i];
                return (
                  <button
                    className="library-row"
                    key={i}
                    aria-pressed={i === index}
                    onMouseEnter={() => hover(item.id)}
                    onMouseLeave={() => hover()}
                    onClick={() => onMove(i)}
                  >
                    <Artwork track={item} />
                    <span>
                      {item.title}
                      <small>{item.channel}</small>
                    </span>
                  </button>
                );
              }}
            />
            {!queue.length && <p>La cola está vacía.</p>}
          </>
        ) : (
          <>
            {view === "now" &&
              (track ? (
                <Artwork track={track} large />
              ) : (
                <img className="full-logo" src={fullLogo} alt="Hiro Music" />
              ))}
            <div className="now-title">
              <h2>{track?.title ?? "Elige una canción"}</h2>
              <p>
                {track?.channel ??
                  "Busca música en YouTube o abre tu biblioteca."}
              </p>
            </div>
            <Lyrics
              key={track?.id}
              track={track}
              player={player}
              expanded={view === "lyrics"}
            />
            {view === "now" && (
              <>
                <div className="info-card">
                  <h3>Contenido relacionado</h3>
                  {related.length === 0 && (
                    <p>
                      {track
                        ? "No hay más pistas de este artista en tu biblioteca."
                        : "Selecciona una canción para ver contenido relacionado."}
                    </p>
                  )}
                  {related.slice(0, 3).map((item, i) => (
                    <button
                      className="library-row"
                      key={item.id}
                      onMouseEnter={() => hover(item.id)}
                      onMouseLeave={() => hover()}
                      onClick={() => onRelated(i)}
                    >
                      <Artwork track={item} />
                      <span>
                        {item.title}
                        <small>{item.channel}</small>
                      </span>
                    </button>
                  ))}
                </div>
                {next.length > 0 && (
                  <div className="info-card">
                    <h3>En la cola</h3>
                    {next.map((item, i) => (
                      <button
                        className="library-row"
                        key={i}
                        onMouseEnter={() => hover(item.id)}
                        onMouseLeave={() => hover()}
                        onClick={() => onMove(index + 1 + i)}
                      >
                        <Artwork track={item} />
                        <span>
                          {item.title}
                          <small>{item.channel}</small>
                        </span>
                      </button>
                    ))}
                    {next.length > 3 && (
                      <button className="soft" onClick={() => onView("queue")}>
                        Ver cola
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
