import { useEffect, useRef, useState } from "react";
import {
  Check,
  Download,
  Heart,
  ListEnd,
  ListMusic,
  ListPlus,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import type { Track } from "../../main/audio";
import type { Playlist } from "../../main/store";
import { Artwork, IconButton } from "./Desktop";
import { Modal } from "./PlaylistDialog";

export type TrackMenuState = {
  track: Track;
  x?: number;
  y?: number;
  inFavoritesView: boolean;
  playlist?: Playlist;
};

export function TrackContextMenu({
  state,
  mobile,
  liked,
  downloaded,
  downloading,
  canDeleteDownload,
  close,
  onToggleFavorite,
  onRemoveFromPlaylist,
  onAddToPlaylist,
  onAddToQueue,
  onDownload,
  onDeleteDownload,
}: {
  state: TrackMenuState;
  mobile: boolean;
  liked: boolean;
  downloaded: boolean;
  downloading: boolean;
  canDeleteDownload: boolean;
  close: () => void;
  onToggleFavorite: (track: Track) => void;
  onRemoveFromPlaylist: (playlist: Playlist, track: Track) => void;
  onAddToPlaylist: (track: Track) => void;
  onAddToQueue: (track: Track) => void;
  onDownload: (track: Track) => void;
  onDeleteDownload: (track: Track) => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) close();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    menuRef.current?.querySelector("button")?.focus();
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [close]);

  const { track, inFavoritesView, playlist } = state;
  const menuWidth = 264;
  const estimatedHeight = 320;
  const desktopStyle =
    !mobile && state.x !== undefined && state.y !== undefined
      ? {
          left: Math.max(
            8,
            Math.min(state.x, window.innerWidth - menuWidth - 8),
          ),
          top: Math.max(
            8,
            Math.min(state.y, window.innerHeight - estimatedHeight - 8),
          ),
        }
      : undefined;

  const actions = (
    <div className="track-menu-actions">
      {inFavoritesView && liked && (
        <button
          type="button"
          className="track-menu-item danger"
          onClick={() => {
            close();
            onToggleFavorite(track);
          }}
        >
          <Heart className="filled-heart" />
          <span>Quitar de Tus Me Gusta</span>
        </button>
      )}

      {playlist?.cloudId && (
        <button
          type="button"
          className="track-menu-item danger"
          onClick={() => {
            close();
            onRemoveFromPlaylist(playlist, track);
          }}
        >
          <Trash2 />
          <span>Quitar de esta playlist</span>
        </button>
      )}

      <button
        type="button"
        className="track-menu-item"
        onClick={() => {
          close();
          onAddToPlaylist(track);
        }}
      >
        <ListPlus />
        <span>Agregar a playlist</span>
      </button>

      <button
        type="button"
        className="track-menu-item"
        onClick={() => {
          close();
          onAddToQueue(track);
        }}
      >
        <ListEnd />
        <span>Agregar a la cola</span>
      </button>

      {!(inFavoritesView && liked) && (
        <button
          type="button"
          className="track-menu-item"
          onClick={() => {
            close();
            onToggleFavorite(track);
          }}
        >
          <Heart className={liked ? "filled-heart" : undefined} />
          <span>{liked ? "Quitar de Tus Me Gusta" : "Me gusta"}</span>
        </button>
      )}

      {downloaded ? (
        canDeleteDownload ? (
          <button
            type="button"
            className="track-menu-item danger"
            onClick={() => {
              close();
              onDeleteDownload(track);
            }}
          >
            <Trash2 />
            <span>Eliminar descarga</span>
          </button>
        ) : (
          <button type="button" className="track-menu-item" disabled>
            <Check />
            <span>Descargado</span>
          </button>
        )
      ) : (
        <button
          type="button"
          className="track-menu-item"
          disabled={downloading}
          onClick={() => {
            close();
            onDownload(track);
          }}
        >
          <Download />
          <span>{downloading ? "Descargando…" : "Descargar"}</span>
        </button>
      )}
    </div>
  );

  if (mobile) {
    return (
      <div
        className="sheet-backdrop"
        role="presentation"
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
      >
        <div
          ref={menuRef}
          className="bottom-sheet"
          role="dialog"
          aria-modal="true"
          aria-label={"Opciones de " + track.title}
        >
          <div className="sheet-handle" aria-hidden />
          <div className="track-menu-head">
            <Artwork track={track} />
            <div className="song-text">
              <strong>{track.title}</strong>
              <small>{track.channel}</small>
            </div>
            <IconButton label="Cerrar opciones" onClick={close}>
              <X />
            </IconButton>
          </div>
          {actions}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={menuRef}
      className="popover panel track-context-menu"
      role="menu"
      aria-label={"Opciones de " + track.title}
      style={desktopStyle}
    >
      <div className="track-menu-head">
        <Artwork track={track} />
        <div className="song-text">
          <strong>{track.title}</strong>
          <small>{track.channel}</small>
        </div>
      </div>
      {actions}
    </div>
  );
}

export function AddToPlaylistModal({
  track,
  playlists,
  close,
  onSelectPlaylist,
  onCreatePlaylist,
}: {
  track: Track;
  playlists: Playlist[];
  close: () => void;
  onSelectPlaylist: (playlistId: number, track: Track) => Promise<void>;
  onCreatePlaylist: (name: string, track: Track) => Promise<void>;
}) {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (creating) inputRef.current?.focus();
  }, [creating]);

  async function submitCreate() {
    const trimmed = newName.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError("");
    try {
      await onCreatePlaylist(trimmed, track);
      close();
    } catch {
      setError("No se pudo crear la playlist. Prueba con otro nombre.");
    } finally {
      setBusy(false);
    }
  }

  async function pickExisting(playlistId: number) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onSelectPlaylist(playlistId, track);
      close();
    } catch {
      setError("No se pudo agregar la canción a la playlist.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Agregar a playlist" close={close}>
      <div className="add-playlist-modal">
        <div className="track-menu-head compact">
          <Artwork track={track} />
          <div className="song-text">
            <strong>{track.title}</strong>
            <small>{track.channel}</small>
          </div>
        </div>

        {!creating ? (
          <button
            type="button"
            className="pill accent create-from-track"
            disabled={busy}
            onClick={() => {
              setError("");
              setCreating(true);
            }}
          >
            <Plus />
            Nueva playlist
          </button>
        ) : (
          <form
            className="quick-create-playlist"
            onSubmit={(e) => {
              e.preventDefault();
              void submitCreate();
            }}
          >
            <input
              ref={inputRef}
              className="field"
              aria-label="Nombre de la nueva playlist"
              placeholder="Nombre de la nueva playlist"
              maxLength={100}
              required
              disabled={busy}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <div className="chips">
              <button
                type="submit"
                className="pill accent"
                disabled={busy || !newName.trim()}
              >
                Crear y agregar
              </button>
              <button
                type="button"
                className="pill"
                disabled={busy}
                onClick={() => {
                  setCreating(false);
                  setNewName("");
                  setError("");
                }}
              >
                Cancelar
              </button>
            </div>
          </form>
        )}

        {error && <p role="alert">{error}</p>}

        <div className="manage-items">
          {playlists.map((pl) => {
            const alreadyIn = pl.entries.some(
              (entry) => (entry.id ?? entry.match?.selected?.id) === track.id,
            );
            return (
              <button
                key={pl.id}
                type="button"
                className="library-row"
                disabled={busy}
                onClick={() => void pickExisting(pl.id)}
              >
                <span className="mini">
                  {pl.cover ? (
                    <img
                      src={pl.cover}
                      width={44}
                      height={44}
                      loading="lazy"
                      decoding="async"
                      alt=""
                    />
                  ) : (
                    <ListMusic />
                  )}
                </span>
                <span className="song-text">
                  <strong>{pl.name}</strong>
                  <small>
                    {pl.entries.length}{" "}
                    {pl.entries.length === 1 ? "pista" : "pistas"}
                  </small>
                </span>
                {alreadyIn && (
                  <Check
                    className="in-playlist-check"
                    aria-label="Ya está en esta playlist"
                  />
                )}
              </button>
            );
          })}
          {!playlists.length && !creating && (
            <p className="secondary">
              Aún no tienes playlists. Usa «+ Nueva playlist» para crear una con
              esta canción.
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}
