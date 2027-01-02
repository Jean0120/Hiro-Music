import { supabase } from "./supabase";
import type { Track } from "../../main/audio";
import type { Playlist, Entry } from "../../main/store";

type Row = {
  id: string;
  name: string;
  user_id: string;
  is_public: boolean;
  share_code: string | null;
  cover_url: string | null;
};
type Song = {
  youtube_id: string;
  title: string;
  artist: string;
  duration: number | null;
  thumbnail_url: string | null;
  position: number;
  playlist_id: string;
};
const fields = "id,name,user_id,is_public,share_code,cover_url";
const likes = "Tus Me Gusta";
export function shareCode(value: string) {
  return /^(?:hiromusic:\/\/playlist\/)?([a-z0-9_-]{4,128})\/?$/i.exec(
    value.trim(),
  )?.[1];
}
function tracks(entries: Entry[]) {
  return entries.flatMap((t) =>
    t.id === null ? (t.match?.selected ? [t.match.selected] : []) : [t],
  );
}
function convert(t: Song): Track {
  return {
    id: t.youtube_id,
    title: t.title,
    channel: t.artist,
    duration: t.duration,
    ...(t.thumbnail_url ? { artwork: t.thumbnail_url } : {}),
  };
}
async function pages<T>(
  query: (offset: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
) {
  const all: T[] = [];
  for (let i = 0; ; i += 500) {
    const { data, error } = await query(i);
    if (error || !data) throw error ?? Error();
    all.push(...data);
    if (data.length < 500) return all;
  }
}
export class Cloud {
  private user: string;
  private ids = new Map<string, number>();

  private favoritesId?: string;
  private next = -1;
  private migrated: string;
  private running = Promise.resolve();
  private cached: Playlist[] = [];
  private likes: Track[] = [];

  constructor(id: string) {
    this.user = id;
    this.migrated = "hiromusic:migration:" + id;
  }

  private number(id: string) {
    if (!this.ids.has(id)) this.ids.set(id, this.next--);
    return this.ids.get(id)!;
  }
  private async rows(id: string) {
    const all = await pages<Song>((i) =>
      supabase
        .from("playlist_tracks")
        .select(
          "youtube_id,title,artist,duration,thumbnail_url,position,playlist_id",
        )
        .eq("playlist_id", id)
        .order("position")
        .order("id")
        .range(i, i + 499),
    );
    return all.map(convert);
  }
  private async create(name: string, cover?: string) {
    const { data, error } = await supabase
      .from("playlists")
      .insert({
        name,
        user_id: this.user,
        is_public: false,
        cover_url: cover ?? null,
      })
      .select(fields)
      .single<Row>();
    if (error || !data) throw error ?? Error();
    return data;
  }
  private async append(id: string, items: Track[], existing: Track[]) {
    const known = new Set(existing.map((t) => t.id));
    const rows: Song[] = [];
    for (const t of items) {
      if (known.has(t.id)) continue;
      known.add(t.id);
      rows.push({
        playlist_id: id,
        youtube_id: t.id,
        title: t.title,
        artist: t.channel,
        duration: t.duration,
        thumbnail_url:
          "artwork" in t && typeof t.artwork === "string" ? t.artwork : null,
        position: existing.length + rows.length,
      });
    }
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await supabase
        .from("playlist_tracks")
        .insert(rows.slice(i, i + 200));
      if (error) throw error;
    }
    return rows.length;
  }
  private serialize<T>(op: () => Promise<T>) {
    const task = this.running.then(() => {
      return op();
    });
    this.running = task.then(
      () => {},
      () => {},
    );
    return task;
  }
  async read() {
    return this.serialize(async () => {
      const backup = await window.runtime.library();
      const ownerKey = "hiromusic:legacy-owner";
      const owner = localStorage.getItem(ownerKey);
      if (!owner) localStorage.setItem(ownerKey, this.user);
      const legacy = !owner || owner === this.user;
      const migration: Record<string, string> = JSON.parse(
        localStorage.getItem(this.migrated) ?? "{}",
      );
      const save = () =>
        localStorage.setItem(this.migrated, JSON.stringify(migration));
      const local = backup.playlists.filter(
        (t) =>
          legacy ||
          localStorage.getItem("hiromusic:import:" + t.id) === this.user,
      );
      const result = await pages<Row>((i) =>
        supabase
          .from("playlists")
          .select(fields)
          .eq("user_id", this.user)
          .order("created_at", { ascending: false })
          .order("id")
          .range(i, i + 499),
      );
      const lists: Playlist[] = [];
      const byId = new Map<string, Playlist>();
      for (const row of result) {
        const entries = await this.rows(row.id);
        if (row.name === likes && !row.is_public) {
          this.favoritesId = row.id;
          this.likes = entries;
          continue;
        }
        const list: Playlist = {
          id: this.number(row.id),
          cloudId: row.id,
          name: row.name,
          cover: row.cover_url ?? undefined,
          source: "local",
          link: null,
          public: row.is_public,
          code: row.share_code ?? undefined,
          entries,
        };
        lists.push(list);
        byId.set(row.id, list);
      }
      if (!result.some((row) => row.id === this.favoritesId)) {
        this.favoritesId = undefined;
        this.likes = [];
      }
      if (legacy && !migration.favorites) {
        const favorites: Track[] = JSON.parse(
          localStorage.getItem("hiromusic:favorites") ?? "[]",
        );
        if (favorites.length) {
          const id = await this.ensureLikes();
          await this.append(id, favorites, this.likes);
          this.likes = await this.rows(id);
        }
        migration.favorites = "done";
        save();
      }
      for (const list of local) {
        const key = String(list.id);
        const selected = tracks(list.entries);
        let id = migration[key];
        if (id === "deleted") continue;
        if (!id) {
          const duplicate = lists.find(
            (l) =>
              l.name === list.name &&
              l.entries.length === selected.length &&
              l.entries.every((t, i) => t.id === selected[i].id),
          );
          if (duplicate) id = duplicate.cloudId!;
          else {
            const row = await this.create(
              list.name === likes ? likes + " (local)" : list.name,
              list.cover,
            );
            id = row.id;
            const cloud: Playlist = {
              id: this.number(id),
              cloudId: id,
              name: row.name,
              source: "local",
              link: null,
              cover: list.cover,
              entries: [],
              public: false,
              code: row.share_code ?? undefined,
            };
            lists.unshift(cloud);
            byId.set(id, cloud);
          }
          migration[key] = id;
          save();
        }
        const remote = byId.get(id);
        if (!remote) continue;

        if (!migration["done:" + key]) {
          await this.append(id, selected, tracks(remote.entries));
          if (selected.length === list.entries.length) {
            migration["done:" + key] = "yes";
            save();
          }
        }
        remote.id = list.id;
        if (list.source === "spotify") {
          remote.source = "spotify";
          remote.link = list.link;
          const present = new Set(selected.map((t) => t.id));
          remote.entries = [
            ...list.entries,
            ...remote.entries.filter((t) => !present.has(t.id!)),
          ];
        } else if (
          !migration["done:" + key] ||
          remote.entries.length < selected.length
        )
          remote.entries = list.entries;
      }
      this.cached = lists;
      return {
        downloads: backup.downloads,
        playlists: lists,
        favorites: this.likes,
      };
    });
  }
  async changeVersion(
    list: Playlist,
    position: number,
    previous: string | undefined,
  ) {
    const local = (await window.runtime.library()).playlists.find(
      (p) => p.id === list.id,
    );
    const entry = local?.entries[position];
    if (!entry || entry.id !== null || !entry.match?.selected) return;
    const track = entry.match.selected;
    if (!previous) {
      await this.add(list, [track]);
      return;
    }
    const { error } = await supabase
      .from("playlist_tracks")
      .update({
        youtube_id: track.id,
        title: track.title,
        artist: track.channel,
        duration: track.duration,
        thumbnail_url: track.artwork ?? null,
      })
      .eq("playlist_id", list.cloudId)
      .eq("youtube_id", previous);
    if (error) throw error;
  }
  private async ensureLikes() {
    if (!this.favoritesId) this.favoritesId = (await this.create(likes)).id;
    return this.favoritesId;
  }
  favorite(track: Track, enabled: boolean) {
    return this.serialize(async () => {
      const id = await this.ensureLikes();
      if (enabled) await this.append(id, [track], await this.rows(id));
      else {
        const { error } = await supabase
          .from("playlist_tracks")
          .delete()
          .eq("playlist_id", id)
          .eq("youtube_id", track.id);
        if (error) throw error;
      }
    });
  }
  add(list: Playlist, items: Track[]) {
    return this.serialize(async () =>
      this.append(list.cloudId!, items, await this.rows(list.cloudId!)),
    );
  }
  removeTrack(list: Playlist, trackId: string) {
    return this.serialize(async () => {
      if (!list.cloudId) throw Error();
      const { error } = await supabase
        .from("playlist_tracks")
        .delete()
        .eq("playlist_id", list.cloudId)
        .eq("youtube_id", trackId);
      if (error) throw error;
    });
  }
  async edit(list: Playlist, name: string, cover: string | null) {
    if (name.trim() === likes) throw Error();
    const { error } = await supabase
      .from("playlists")
      .update({ name: name.trim(), cover_url: cover })
      .eq("id", list.cloudId)
      .eq("user_id", this.user)
      .select("id")
      .single();
    if (error) throw error;
  }
  async remove(list: Playlist) {
    const { error } = await supabase
      .from("playlists")
      .delete()
      .eq("id", list.cloudId)
      .eq("user_id", this.user)
      .select("id")
      .single();
    if (error) throw error;
    if (list.id > 0) {
      const migration = JSON.parse(localStorage.getItem(this.migrated) ?? "{}");
      migration[list.id] = "deleted";
      localStorage.setItem(this.migrated, JSON.stringify(migration));
    }
  }
  async visibility(list: Playlist, value: boolean) {
    const patch = {
      is_public: value,
      ...(value && !list.code
        ? { share_code: crypto.randomUUID().replaceAll("-", "").slice(0, 12) }
        : {}),
    };
    const { error } = await supabase
      .from("playlists")
      .update(patch)
      .eq("id", list.cloudId)
      .eq("user_id", this.user)
      .select("id")
      .single();
    if (error) throw error;
  }
  async shared(code: string) {
    const { data, error } = await supabase
      .from("playlists")
      .select(fields)
      .eq("share_code", code)
      .eq("is_public", true)
      .single<Row>();
    if (error || !data) throw Error();
    return { name: data.name, items: await this.rows(data.id), id: data.id };
  }
  async save(name: string, items: Track[] = []) {
    if (name.trim() === likes) throw Error();
    const same = this.cached.find(
      (p) =>
        p.name === name &&
        p.entries.length === items.length &&
        p.entries.every((t, i) => t.id === items[i].id),
    );
    if (same && items.length) return same.id;
    const row = await this.create(name);
    await this.append(row.id, items, []);
    return this.number(row.id);
  }
  markImport(id: number) {
    localStorage.setItem("hiromusic:import:" + id, this.user);
  }
}
