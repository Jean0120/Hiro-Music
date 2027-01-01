import { DatabaseSync } from "node:sqlite";
import type { Track } from "./audio";
import {
  bestVersions,
  catalogTie,
  normalize,
  type Candidate,
} from "./studio.ts";
export type Match = {
  options: Candidate[];
  selected?: Candidate;
  manual: boolean;
  error?: string;
};
export type SpotifyEntry = {
  id: null;
  title: string;
  channel: string;
  durationMs: number;
  match?: Match;
};
export type Entry = Track | SpotifyEntry;
export const keyFor = (item: SpotifyEntry) =>
  JSON.stringify([
    normalize(item.title),
    normalize(item.channel),
    item.durationMs,
  ]);
export type Playlist = {
  id: number;
  name: string;
  source: "local" | "youtube" | "spotify";
  link: string | null;
  cover?: string;
  entries: Entry[];
  cloudId?: string;
  public?: boolean;
  code?: string;
};
export type Library = { downloads: Track[]; playlists: Playlist[] };
export const validId = (value: unknown): value is string =>
  typeof value === "string" && /^[\w-]{11}$/.test(value);
export function isTrack(value: unknown): value is Track {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    validId(row.id) &&
    typeof row.title === "string" &&
    !!row.title.trim() &&
    row.title.length <= 1000 &&
    typeof row.channel === "string" &&
    row.channel.length <= 1000 &&
    (row.duration === null ||
      (typeof row.duration === "number" &&
        Number.isFinite(row.duration) &&
        row.duration >= 0))
  );
}
export class Store {
  private db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path, { enableForeignKeyConstraints: true });
    this.db.exec(`
CREATE TABLE IF NOT EXISTS downloads(id TEXT PRIMARY KEY,title TEXT,channel TEXT,duration INTEGER,status TEXT NOT NULL CHECK(status IN ('pending','complete','failed','missing')));
CREATE TABLE IF NOT EXISTS playlists(id INTEGER PRIMARY KEY,name TEXT NOT NULL,source TEXT NOT NULL,link TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS covers(playlist INTEGER PRIMARY KEY REFERENCES playlists(id) ON DELETE CASCADE, image TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entries(playlist INTEGER REFERENCES playlists(id) ON DELETE CASCADE,position INTEGER NOT NULL,id TEXT,title TEXT NOT NULL,channel TEXT NOT NULL,duration INTEGER,durationMs INTEGER,PRIMARY KEY(playlist,position));
CREATE TABLE IF NOT EXISTS preferences(title TEXT,channel TEXT,duration INTEGER,id TEXT NOT NULL,PRIMARY KEY(title,channel,duration));
CREATE TABLE IF NOT EXISTS matches(song TEXT PRIMARY KEY,options TEXT NOT NULL,selected TEXT,manual INTEGER NOT NULL,error TEXT);
UPDATE downloads SET status='failed' WHERE status='pending';
`);
    // Reevalúa solo los empates pendientes de importaciones anteriores.
    const pending = this.db
      .prepare(
        "SELECT song,options FROM matches WHERE selected IS NULL AND manual=0 AND error IS NULL",
      )
      .all();
    for (const row of pending) {
      const options = JSON.parse(String(row.options)) as Candidate[];
      if (catalogTie(options)) {
        const [title, channel, durationMs] = JSON.parse(String(row.song));
        this.resolve({ id: null, title, channel, durationMs }, options);
      }
    }
  }
  close() {
    this.db.close();
  }
  status(id: string, status: "pending" | "failed" | "missing") {
    this.db
      .prepare(
        "INSERT INTO downloads(id,status) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status",
      )
      .run(id, status);
  }
  complete(track: Track) {
    this.db
      .prepare(
        "INSERT INTO downloads(id,title,channel,duration,status) VALUES(?,?,?,?,'complete') ON CONFLICT(id) DO UPDATE SET title=excluded.title,channel=excluded.channel,duration=excluded.duration,status='complete'",
      )
      .run(track.id, track.title, track.channel, track.duration);
  }
  downloads() {
    return this.db
      .prepare(
        "SELECT id,title,channel,duration FROM downloads WHERE status='complete' ORDER BY rowid DESC",
      )
      .all() as Track[];
  }
  match(song: SpotifyEntry): Match | undefined {
    const row = this.db
      .prepare("SELECT options,selected,manual,error FROM matches WHERE song=?")
      .get(keyFor(song));
    if (!row) return undefined;
    const options = JSON.parse(String(row.options)) as Candidate[];
    return {
      options,
      selected: options.find((item) => item.id === row.selected),
      manual: !!row.manual,
      error: typeof row.error === "string" ? row.error : undefined,
    };
  }
  resolve(song: SpotifyEntry, options: Candidate[], error?: string) {
    const previous = this.match(song);
    if (error && previous?.selected) return;
    const winners = bestVersions(options, song.durationMs);
    const remembered =
      previous?.manual &&
      options.find((item) => item.id === previous.selected?.id);
    const preferred = options.find(
      (item) =>
        this.isPreferred(item) &&
        (item.matchScore === undefined || item.matchScore >= 0),
    );
    const selected =
      remembered ||
      preferred ||
      (winners.length === 1 && (winners[0].matchScore ?? 0) >= 0
        ? winners[0]
        : undefined);
    this.db
      .prepare("INSERT OR REPLACE INTO matches VALUES(?,?,?,?,?)")
      .run(
        keyFor(song),
        JSON.stringify(options),
        selected?.id ?? null,
        remembered ? 1 : 0,
        error ?? null,
      );
  }
  choose(song: SpotifyEntry, id: string) {
    const match = this.match(song);
    if (!match?.options.some((item) => item.id === id))
      throw new Error("Versión inválida.");
    this.db
      .prepare("UPDATE matches SET selected=?,manual=1 WHERE song=?")
      .run(id, keyFor(song));
  }
  private isPreferred(item: Track) {
    return !!this.db
      .prepare("SELECT 1 FROM preferences WHERE id=? AND duration=?")
      .get(item.id, item.duration ?? -1);
  }
  order(entries: Candidate[]) {
    const saved = new Set(
      this.db
        .prepare("SELECT selected FROM matches WHERE manual=1")
        .all()
        .map((row) => row.selected),
    );
    const priority = (item: Candidate) =>
      saved.has(item.id) ? 2 : this.isPreferred(item) ? 1 : 0;
    return entries.sort((a, b) => priority(b) - priority(a));
  }
  library(): Library {
    const entries = this.db.prepare(
      "SELECT id,title,channel,duration,durationMs FROM entries WHERE playlist=? ORDER BY position",
    );
    const playlists = this.db
      .prepare(
        "SELECT id,name,source,link,image AS cover FROM playlists LEFT JOIN covers ON playlist=id ORDER BY id DESC",
      )
      .all()
      .map((row) => ({
        ...row,
        entries: entries.all(row.id).map((item) =>
          item.id === null
            ? {
                ...item,
                match: this.match({
                  id: null,
                  title: String(item.title),
                  channel: String(item.channel),
                  durationMs: Number(item.durationMs),
                }),
              }
            : item,
        ),
      })) as Playlist[];
    return { downloads: this.downloads(), playlists };
  }
  private transaction<T>(fn: () => T) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  private insert(id: number, position: number, track: Entry) {
    this.db
      .prepare("INSERT INTO entries VALUES(?,?,?,?,?,?,?)")
      .run(
        id,
        position,
        track.id,
        track.title,
        track.channel,
        track.id === null ? null : track.duration,
        track.id === null ? track.durationMs : null,
      );
  }
  save(
    name: string,
    source: Playlist["source"],
    link: string | null,
    items: Entry[],
  ) {
    return this.transaction(() => {
      const existing = link
        ? this.db.prepare("SELECT id FROM playlists WHERE link=?").get(link)
        : undefined;
      const id = existing
        ? Number(existing.id)
        : Number(
            this.db
              .prepare("INSERT INTO playlists(name,source,link) VALUES(?,?,?)")
              .run(name, source, link).lastInsertRowid,
          );
      if (existing) {
        this.db.prepare("UPDATE playlists SET name=? WHERE id=?").run(name, id);
        this.db.prepare("DELETE FROM entries WHERE playlist=?").run(id);
      }
      items.forEach((item, i) => this.insert(id, i, item));
      return id;
    });
  }
  edit(id: number, name: string, cover: string | null) {
    this.transaction(() => {
      if (
        !this.db.prepare("UPDATE playlists SET name=? WHERE id=?").run(name, id)
          .changes
      )
        throw new Error("Playlist inexistente");
      if (cover)
        this.db
          .prepare("INSERT OR REPLACE INTO covers VALUES(?,?)")
          .run(id, cover);
      else this.db.prepare("DELETE FROM covers WHERE playlist=?").run(id);
    });
  }
  remove(id: number) {
    this.db.prepare("DELETE FROM playlists WHERE id=?").run(id);
  }
  add(id: number, track: Track) {
    this.addMany(id, [track]);
  }
  addMany(id: number, tracks: Track[]) {
    return this.transaction(() => {
      const list = this.db
        .prepare("SELECT id FROM playlists WHERE id=?")
        .get(id);
      if (!list) throw new Error("Playlist inexistente");
      const entries = this.db
        .prepare(
          "SELECT id,title,channel,durationMs FROM entries WHERE playlist=? ORDER BY position",
        )
        .all(id);
      const ids = new Set(
        entries.map(
          (row) =>
            row.id ??
            this.match({
              id: null,
              title: String(row.title),
              channel: String(row.channel),
              durationMs: Number(row.durationMs),
            })?.selected?.id,
        ),
      );
      let added = 0;
      for (const track of tracks) {
        if (ids.has(track.id)) continue;
        this.insert(id, entries.length + added, track);
        this.prefer(track);
        ids.add(track.id);
        added++;
      }
      return added;
    });
  }
  prefer(track: Track) {
    this.db
      .prepare("INSERT OR REPLACE INTO preferences VALUES(?,?,?,?)")
      .run(
        track.title.trim().toLowerCase(),
        track.channel.trim().toLowerCase(),
        track.duration ?? -1,
        track.id,
      );
  }
}
