import { createHash } from "node:crypto"
import { mkdirSync, renameSync, rmSync } from "node:fs"
import { dirname, join } from "node:path"
import { DatabaseSync } from "node:sqlite"

/**
 * The photo library: saved photos, each in one folder or in none (the
 * Images queue), in one SQLite file. Photos are stored inside the database
 * with a small thumbnail each, so the whole library is a single file that is
 * easy to copy somewhere safe.
 *
 * A picture is saved once: every photo keeps the SHA-256 of its own bytes
 * and of the original it was edited from, and a new photo whose bytes or
 * original match any of those, in any folder or none, is refused.
 */

/** SQLite's quick integrity check: "ok", or what is wrong. */
export function quickCheck(db: DatabaseSync): string {
  const rows = db.prepare("PRAGMA quick_check").all() as {
    quick_check: string
  }[]
  return rows.map((row) => row.quick_check).join("; ") || "no answer"
}

/** SHA-256 of some bytes, as hex. */
export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex")
}

/**
 * The colours a folder can be, named after the Heatwave background's palette
 * (plus the night glow orange). The hex values live in the app
 * (`FOLDER_COLORS` in src/lib/library.ts); the server only checks names.
 */
export const COLOR_NAMES = [
  "indigo",
  "periwinkle",
  "olive",
  "mint",
  "sand",
  "ember",
] as const
export type ColorName = (typeof COLOR_NAMES)[number]

export function isColor(value: unknown): value is ColorName {
  return COLOR_NAMES.includes(value as ColorName)
}

export type Folder = {
  id: number
  name: string
  color: ColorName
  createdAt: number
  count: number
  /** Id of the newest photo, shown as the folder's cover, or null when empty. */
  cover: number | null
  /** Ids of its newest photos, newest first, at most PREVIEW_COUNT. */
  previews: number[]
}

/** How many photos a folder shows when it fans open. */
export const PREVIEW_COUNT = 3

export type Photo = {
  id: number
  /** Its folder, or null while it is only in the Images queue. */
  folderId: number | null
  name: string
  type: string
  bytes: number
  /** True when it was saved from the editor with a look applied. */
  edited: boolean
  createdAt: number
  /** SHA-256 of the stored bytes. */
  hash: string
  /** SHA-256 of the original it was made from (its own hash if uploaded as is). */
  sourceHash: string
}

export type NewPhoto = {
  name: string
  type: string
  data: Uint8Array
  thumb: Uint8Array
  edited: boolean
  /** The original the photo was edited from; leave out when it is the original. */
  source?: Uint8Array
}

/** What saving a photo did: saved it, or found the same picture already saved. */
export type AddResult =
  { saved: true; photo: Photo } | { saved: false; existing: Photo }

/** Longest name we keep for a folder or photo. */
export const MAX_NAME = 120

/** A name trimmed and cut to length, or null when nothing is left. */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  // eslint-disable-next-line no-control-regex -- stripping them is the point
  const name = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim()
  return name ? name.slice(0, MAX_NAME) : null
}

type PhotoRow = {
  id: number
  folder_id: number | null
  name: string
  type: string
  bytes: number
  edited: number
  created_at: number
  hash: string
  source_hash: string
}

const PHOTO_COLUMNS =
  "id, folder_id, name, type, bytes, edited, created_at, hash, source_hash"

const PHOTOS_TABLE = `
  CREATE TABLE IF NOT EXISTS photos (
    id INTEGER PRIMARY KEY,
    folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    edited INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    hash TEXT NOT NULL DEFAULT '',
    source_hash TEXT NOT NULL DEFAULT '',
    data BLOB NOT NULL,
    thumb BLOB NOT NULL
  );
  CREATE INDEX IF NOT EXISTS photos_folder ON photos(folder_id, id);
  CREATE INDEX IF NOT EXISTS photos_hash ON photos(hash);
  CREATE INDEX IF NOT EXISTS photos_source_hash ON photos(source_hash);
`

function toPhoto(row: PhotoRow): Photo {
  return {
    id: row.id,
    folderId: row.folder_id,
    name: row.name,
    type: row.type,
    bytes: row.bytes,
    edited: row.edited === 1,
    createdAt: row.created_at,
    hash: row.hash,
    sourceHash: row.source_hash,
  }
}

export class Library {
  readonly db: DatabaseSync

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true })
    this.db = new DatabaseSync(path)
    // Refuse to work on a damaged file: restoring a backup is the way out,
    // and writing more into it would only bury the damage.
    const check = quickCheck(this.db)
    if (check !== "ok") {
      this.db.close()
      throw new Error(
        `The library at ${path} is damaged (${check}). Restore it from a backup; see "The library" in CLAUDE.md.`
      )
    }
    // WAL with full sync: a save that was answered is on disk, even if the
    // machine loses power the next moment.
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA foreign_keys = ON;
    `)
    // Before changing the shape of an existing library, keep a copy of it.
    if (path !== ":memory:" && this.needsUpgrade())
      this.backupTo(
        join(dirname(path), `photoeditor-before-upgrade-${Date.now()}.db`)
      )
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS folders (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `)
    this.migratePhotos()
    this.db.exec(PHOTOS_TABLE)
    // Folders are ordered by hand (drag and drop). Libraries made before
    // that keep their creation order.
    const columns = this.db.prepare("PRAGMA table_info(folders)").all() as {
      name: string
    }[]
    this.db.exec("BEGIN")
    try {
      this.upgradeFolders(columns.map((column) => column.name))
      this.db.exec("COMMIT")
    } catch (error) {
      this.db.exec("ROLLBACK")
      throw error
    }
  }

  /** True when this library is older than the code and will be upgraded. */
  private needsUpgrade(): boolean {
    const names = (table: string) =>
      (
        this.db.prepare(`PRAGMA table_info(${table})`).all() as {
          name: string
        }[]
      ).map((column) => column.name)
    const folders = names("folders")
    const photos = names("photos")
    return (
      (folders.length > 0 &&
        (!folders.includes("position") || !folders.includes("color"))) ||
      (photos.length > 0 && !photos.includes("hash"))
    )
  }

  /** Add the folder columns that came after the first version. */
  private upgradeFolders(columns: string[]) {
    if (!columns.includes("position")) {
      this.db.exec(`
        ALTER TABLE folders ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
        UPDATE folders SET position = id;
      `)
    }
    // Each folder has a colour. Folders made before that get the palette
    // in turn, so they do not all look the same.
    if (!columns.includes("color")) {
      this.db.exec(
        "ALTER TABLE folders ADD COLUMN color TEXT NOT NULL DEFAULT 'periwinkle'"
      )
      const update = this.db.prepare(
        "UPDATE folders SET color = ? WHERE id = ?"
      )
      const ids = this.db
        .prepare("SELECT id FROM folders ORDER BY position, id")
        .all() as { id: number }[]
      ids.forEach(({ id }, index) => update.run(COLOR_NAMES[index % 5], id))
    }
  }

  /**
   * Libraries from before the Images queue had every photo in a folder and
   * no hashes. Rebuild the table so a photo can be in no folder (and lands
   * back in the queue when its folder is deleted), and hash what is there.
   */
  private migratePhotos() {
    const columns = this.db.prepare("PRAGMA table_info(photos)").all() as {
      name: string
    }[]
    if (columns.length === 0 || columns.some((c) => c.name === "hash")) return
    this.db.exec("PRAGMA foreign_keys = OFF; BEGIN")
    try {
      this.db.exec(`
        ALTER TABLE photos RENAME TO photos_old;
        DROP INDEX IF EXISTS photos_folder;
        ${PHOTOS_TABLE}
        INSERT INTO photos
          (id, folder_id, name, type, bytes, edited, created_at, data, thumb)
          SELECT id, folder_id, name, type, bytes, edited, created_at, data, thumb
          FROM photos_old;
        DROP TABLE photos_old;
      `)
      const rows = this.db.prepare("SELECT id, data FROM photos").all() as {
        id: number
        data: Uint8Array
      }[]
      const update = this.db.prepare(
        "UPDATE photos SET hash = ?, source_hash = ? WHERE id = ?"
      )
      for (const row of rows) {
        const hash = sha256(row.data)
        update.run(hash, hash, row.id)
      }
      this.db.exec("COMMIT")
    } catch (error) {
      this.db.exec("ROLLBACK")
      throw error
    } finally {
      this.db.exec("PRAGMA foreign_keys = ON")
    }
  }

  close() {
    this.checkpoint()
    this.db.close()
  }

  /**
   * Fold the write-ahead log into the main file, so the main file alone is
   * the whole library (for anyone copying it by hand). Saves are already
   * safe without this; it runs after each backup and on close.
   */
  checkpoint() {
    try {
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)")
    } catch {
      // Busy with a reader: the next one will do it.
    }
  }

  folders(): Folder[] {
    const rows = this.db
      .prepare(
        `SELECT f.id, f.name, f.color, f.created_at AS createdAt,
                COUNT(p.id) AS count, MAX(p.id) AS cover
         FROM folders f LEFT JOIN photos p ON p.folder_id = f.id
         GROUP BY f.id ORDER BY f.position, f.id`
      )
      .all() as Omit<Folder, "previews">[]
    const newest = this.db.prepare(
      "SELECT id FROM photos WHERE folder_id = ? ORDER BY id DESC LIMIT ?"
    )
    return rows.map((row) => ({
      ...row,
      previews: (newest.all(row.id, PREVIEW_COUNT) as { id: number }[]).map(
        (photo) => photo.id
      ),
    }))
  }

  folder(id: number): Folder | null {
    return this.folders().find((folder) => folder.id === id) ?? null
  }

  createFolder(name: string, now = Date.now()): Folder {
    const { lastInsertRowid } = this.db
      .prepare(
        `INSERT INTO folders (name, created_at, position, color)
         VALUES (?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM folders), ?)`
      )
      // New folders take the next colour of the background's palette.
      .run(name, now, COLOR_NAMES[this.folders().length % 5])
    return this.folder(Number(lastInsertRowid))!
  }

  /** Change a folder's colour. */
  setFolderColor(id: number, color: ColorName): Folder | null {
    this.db.prepare("UPDATE folders SET color = ? WHERE id = ?").run(color, id)
    return this.folder(id)
  }

  renameFolder(id: number, name: string): Folder | null {
    this.db.prepare("UPDATE folders SET name = ? WHERE id = ?").run(name, id)
    return this.folder(id)
  }

  /**
   * Put the folders in the order given. `ids` must name every folder exactly
   * once; anything else is refused and nothing changes.
   */
  reorderFolders(ids: number[]): boolean {
    const existing = this.folders().map((folder) => folder.id)
    if (
      ids.length !== existing.length ||
      new Set(ids).size !== ids.length ||
      !ids.every((id) => existing.includes(id))
    )
      return false
    const update = this.db.prepare(
      "UPDATE folders SET position = ? WHERE id = ?"
    )
    this.db.exec("BEGIN")
    try {
      ids.forEach((id, index) => update.run(index + 1, id))
      this.db.exec("COMMIT")
    } catch (error) {
      this.db.exec("ROLLBACK")
      throw error
    }
    return true
  }

  /**
   * Delete a folder. Its photos are kept and go back to the Images queue.
   * False if there was no such folder.
   */
  deleteFolder(id: number): boolean {
    return (
      this.db.prepare("DELETE FROM folders WHERE id = ?").run(id).changes > 0
    )
  }

  /** Every photo, newest first, or only one folder's. */
  photos(folderId?: number): Photo[] {
    const rows = (
      folderId === undefined
        ? this.db
            .prepare(`SELECT ${PHOTO_COLUMNS} FROM photos ORDER BY id DESC`)
            .all()
        : this.db
            .prepare(
              `SELECT ${PHOTO_COLUMNS} FROM photos
               WHERE folder_id = ? ORDER BY id DESC`
            )
            .all(folderId)
    ) as PhotoRow[]
    return rows.map(toPhoto)
  }

  photo(id: number): Photo | null {
    const row = this.db
      .prepare(`SELECT ${PHOTO_COLUMNS} FROM photos WHERE id = ?`)
      .get(id) as PhotoRow | undefined
    return row ? toPhoto(row) : null
  }

  /** A saved photo whose bytes or original have one of these hashes. */
  findByHash(...hashes: string[]): Photo | null {
    const marks = hashes.map(() => "?").join(", ")
    const row = this.db
      .prepare(
        `SELECT ${PHOTO_COLUMNS} FROM photos
         WHERE hash IN (${marks}) OR source_hash IN (${marks}) LIMIT 1`
      )
      .get(...hashes, ...hashes) as PhotoRow | undefined
    return row ? toPhoto(row) : null
  }

  /**
   * Save a photo into a folder, or into the Images queue when `folderId` is
   * null, unless the same picture is already saved anywhere.
   */
  addPhoto(
    folderId: number | null,
    photo: NewPhoto,
    now = Date.now()
  ): AddResult {
    const hash = sha256(photo.data)
    const sourceHash = photo.source ? sha256(photo.source) : hash
    const existing = this.findByHash(hash, sourceHash)
    if (existing) return { saved: false, existing }
    const { lastInsertRowid } = this.db
      .prepare(
        `INSERT INTO photos
           (folder_id, name, type, bytes, edited, created_at, hash,
            source_hash, data, thumb)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        folderId,
        photo.name,
        photo.type,
        photo.data.byteLength,
        photo.edited ? 1 : 0,
        now,
        hash,
        sourceHash,
        photo.data,
        photo.thumb
      )
    return { saved: true, photo: this.photo(Number(lastInsertRowid))! }
  }

  /** The photo's file or thumbnail bytes, or null if it is gone. */
  bytes(id: number, which: "data" | "thumb"): Uint8Array | null {
    const column = which === "data" ? "data" : "thumb"
    const row = this.db
      .prepare(`SELECT ${column} AS bytes FROM photos WHERE id = ?`)
      .get(id) as { bytes: Uint8Array } | undefined
    return row?.bytes ?? null
  }

  /** Rename a photo, or move it to another folder or (null) the queue. */
  updatePhoto(
    id: number,
    change: { name?: string; folderId?: number | null }
  ): Photo | null {
    if (change.name !== undefined)
      this.db
        .prepare("UPDATE photos SET name = ? WHERE id = ?")
        .run(change.name, id)
    if (change.folderId !== undefined)
      this.db
        .prepare("UPDATE photos SET folder_id = ? WHERE id = ?")
        .run(change.folderId, id)
    return this.photo(id)
  }

  deletePhoto(id: number): boolean {
    return (
      this.db.prepare("DELETE FROM photos WHERE id = ?").run(id).changes > 0
    )
  }

  /**
   * Write a consistent copy of the whole library to `path`, replacing any
   * copy already there. The copy is written beside it, checked, and only
   * then moved into place, so a crash or a bad copy never replaces a good
   * backup.
   */
  backupTo(path: string) {
    mkdirSync(dirname(path), { recursive: true })
    const temp = join(dirname(path), `.${Date.now()}.tmp.db`)
    try {
      this.db.prepare("VACUUM INTO ?").run(temp)
      const copy = new DatabaseSync(temp, { readOnly: true })
      const check = quickCheck(copy)
      copy.close()
      if (check !== "ok")
        throw new Error(`The backup copy failed its check: ${check}`)
      renameSync(temp, path)
    } finally {
      rmSync(temp, { force: true })
    }
  }
}
