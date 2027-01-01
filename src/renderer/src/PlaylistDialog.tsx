import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ListMusic, Search, X } from "lucide-react";
import { Artwork, IconButton } from "./Desktop";
import type { Playlist } from "../../main/store";
import type { Track } from "../../main/audio";

export function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="version-dialog management"
      aria-label={title}
      onCancel={close}
    >
      <div className="panel-head">
        <h2>{title}</h2>
        <IconButton label="Cerrar" onClick={close}>
          <X />
        </IconButton>
      </div>
      {children}
    </dialog>
  );
}
export type Management = { list: Playlist; action: "edit" | "remove" | "add" };
async function thumbnail(file: File) {
  if (
    file.size > 12000000 ||
    !["image/jpeg", "image/png", "image/webp"].includes(file.type)
  )
    throw new Error();
  const image = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 384;
  const side = Math.min(image.width, image.height);
  canvas
    .getContext("2d")!
    .drawImage(
      image,
      (image.width - side) / 2,
      (image.height - side) / 2,
      side,
      side,
      0,
      0,
      384,
      384,
    );
  image.close();
  return canvas.toDataURL("image/jpeg", 0.87);
}
export function PlaylistDialog({
  list,
  action,
  close,
  favorites,
  changed,
  cloud,
}: {
  list: Playlist;
  action: Management["action"];
  close: () => void;
  favorites: Track[];
  changed: (message: string) => void;
  cloud: import("./cloud").Cloud;
}) {
  const [name, setName] = useState(list.name);
  const [cover, setCover] = useState(list.cover ?? null);
  const [tab, setTab] = useState<"search" | "likes">("search");
  const [query, setQuery] = useState("");
  const [tracks, setTracks] = useState<Track[]>([]);
  const [checks, setChecks] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [added, setAdded] = useState<string[]>([]);
  const existing = new Set([
    ...added,
    ...list.entries.map((t) => t.id ?? t.match?.selected?.id),
  ]);
  const available = favorites.filter((t) => !existing.has(t.id));
  const all =
    available.length > 0 && available.every((t) => checks.includes(t.id));
  async function save(items: Track[] = []) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      if (action === "edit") await cloud.edit(list, name, cover);
      else if (action === "remove") await cloud.remove(list);
      else {
        const count = await cloud.add(list, items);
        setAdded((ids) => [...ids, ...items.map((t) => t.id)]);
        setChecks([]);
        setMessage(
          count
            ? count + " añadidas a " + list.name
            : "Ya están en la playlist.",
        );
        if (tab === "search") {
          changed("Canciones añadidas.");
          return;
        }
      }
      changed(
        action === "remove"
          ? "Playlist eliminada."
          : action === "edit"
            ? "Playlist actualizada."
            : "Canciones añadidas.",
      );
      close();
    } catch {
      setMessage("No se pudo completar la operación. Inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  }
  async function search() {
    setBusy(true);
    setMessage("");
    try {
      const result = await window.runtime.lookup(query);
      setTracks(result);
      if (!result.length) setMessage("No se encontraron canciones de estudio.");
    } catch {
      setMessage("No se pudo buscar. Inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={
        {
          edit: "Editar playlist",
          remove: "Eliminar playlist",
          add: "Agregar canciones",
        }[action]
      }
      close={close}
    >
      {action === "edit" ? (
        <form
          className="manage-stack"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="cover-editor">
            <span className="mini">
              {cover ? <img src={cover} alt="Portada" /> : <ListMusic />}
            </span>
            <label className="pill">
              Cambiar portada
              <input
                type="file"
                className="sr-only"
                accept="image/jpeg,image/png,image/webp"
                disabled={busy}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setBusy(true);
                  try {
                    setCover(await thumbnail(file));
                    setMessage("");
                  } catch {
                    setMessage(
                      "Elige una imagen JPG, PNG o WebP de hasta 12 MB.",
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
              />
            </label>
            {cover && (
              <button
                type="button"
                className="soft"
                onClick={() => setCover(null)}
              >
                Quitar
              </button>
            )}
          </div>
          <input
            className="field"
            aria-label="Nombre de playlist"
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button className="pill accent" disabled={busy || !name.trim()}>
            Guardar cambios
          </button>
        </form>
      ) : action === "remove" ? (
        <>
          <p>
            ¿Eliminar «{list.name}» de tu biblioteca? Tus descargas se
            conservarán.
          </p>
          <div className="chips">
            <button className="pill" onClick={close}>
              Cancelar
            </button>
            <button
              className="pill accent"
              disabled={busy}
              onClick={() => void save()}
            >
              Eliminar
            </button>
          </div>
        </>
      ) : (
        <>
          <p>{list.name}</p>
          <div className="chips">
            {(["search", "likes"] as const).map((value) => (
              <button
                key={value}
                disabled={busy}
                aria-pressed={tab === value}
                className="pill"
                onClick={() => {
                  setTab(value);
                  setMessage("");
                }}
              >
                {value === "search" ? "Buscar canciones" : "Desde Tus Me Gusta"}
              </button>
            ))}
          </div>
          {tab === "search" ? (
            <form
              className="field"
              onSubmit={(e) => {
                e.preventDefault();
                void search();
              }}
            >
              <input
                aria-label="Buscar canciones para la playlist"
                maxLength={200}
                placeholder="Canción o artista"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <button
                disabled={busy || !query.trim()}
                aria-label="Buscar canciones"
              >
                <Search />
              </button>
            </form>
          ) : (
            <button
              className="soft"
              disabled={!available.length || busy}
              onClick={() => setChecks(all ? [] : available.map((t) => t.id))}
            >
              {all ? "Deseleccionar todas" : "Seleccionar todas"}
            </button>
          )}
          <div className="manage-items">
            {(tab === "search" ? tracks : favorites).map((t) => {
              const saved = existing.has(t.id);
              return (
                <div className="library-row" key={t.id}>
                  <Artwork track={t} />
                  <span className="song-text">
                    {t.title}
                    <small>{t.channel}</small>
                  </span>
                  {saved ? (
                    <Check aria-label="Ya guardada" />
                  ) : tab === "search" ? (
                    <button
                      className="pill"
                      disabled={busy}
                      onClick={() => void save([t])}
                    >
                      Añadir
                    </button>
                  ) : (
                    <input
                      type="checkbox"
                      aria-label={t.title}
                      checked={checks.includes(t.id)}
                      disabled={busy}
                      onChange={(e) =>
                        setChecks(
                          e.target.checked
                            ? [...checks, t.id]
                            : checks.filter((id) => id !== t.id),
                        )
                      }
                    />
                  )}
                </div>
              );
            })}
          </div>
          {tab === "likes" && (
            <>
              {!favorites.length && (
                <p>Aún no tienes canciones en Tus Me Gusta.</p>
              )}
              <button
                className="pill accent"
                disabled={busy || !checks.length}
                onClick={() =>
                  void save(available.filter((t) => checks.includes(t.id)))
                }
              >
                Añadir seleccionadas ({checks.length})
              </button>
            </>
          )}
        </>
      )}
      {message && <p role="status">{message}</p>}
    </Modal>
  );
}
