import { createHash } from "node:crypto"
import { mkdirSync, renameSync, rmSync } from "node:fs"
import { dirname, join } from "node:path"
import { DatabaseSync } from "node:sqlite"

/**
 * The photo library: people's accounts and, for each, their saved photos,
 * each in one of their folders or in none (their Images queue), in one
 * SQLite file. Everything a person saved is theirs alone: reach it through
 * `library.forUser(id)`, which only ever sees that person's rows. Photos are stored inside the database
 * with a small thumbnail each, so the whole library is a single file that is
 * easy to copy somewhere safe.
 *
 * A picture is saved once per person: every photo keeps the SHA-256 of its
 * own bytes and of the original it was edited from, and a new photo whose
 * bytes or original match any of theirs, in any folder or none, is refused.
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

/** Where notifications appear on screen. */
export const TOAST_POSITIONS = [
  "top-left",
  "top-center",
  "top-right",
  "bottom-left",
  "bottom-center",
  "bottom-right",
] as const
export type ToastPosition = (typeof TOAST_POSITIONS)[number]

/** A person's own settings. */
export type Settings = { toastPosition: ToastPosition }

export const DEFAULT_SETTINGS: Settings = { toastPosition: "top-center" }

/** Settings as stored, with anything unknown or missing set to the default. */
export function cleanSettings(raw: unknown): Settings {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >
  return {
    toastPosition: TOAST_POSITIONS.includes(
      value.toastPosition as ToastPosition
    )
      ? (value.toastPosition as ToastPosition)
      : DEFAULT_SETTINGS.toastPosition,
  }
}

export type User = {
  id: number
  /** What they sign in with. Unique, compared without case. */
  username: string
  /** What the app calls them. */
  displayName: string
  settings: Settings
  /** Changes whenever the profile photo does, or null when there is none. */
  avatar: number | null
  createdAt: number
}

type UserRow = {
  id: number
  username: string
  display_name: string
  settings: string
  avatar_at: number | null
  created_at: number
}

function toUser(row: UserRow): User {
  let settings: unknown = {}
  try {
    settings = JSON.parse(row.settings)
  } catch {
    // Unreadable settings fall back to the defaults.
  }
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    settings: cleanSettings(settings),
    avatar: row.avatar_at,
    createdAt: row.created_at,
  }
}

const USER_COLUMNS =
  "id, username, display_name, settings, avatar_at, created_at"

const USERS_TABLE = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password TEXT NOT NULL,
    display_name TEXT NOT NULL,
    settings TEXT NOT NULL DEFAULT '{}',
    avatar BLOB,
    avatar_type TEXT,
    avatar_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
`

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
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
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

/** Indexes on the owner columns, made once those columns exist. */
const OWNER_INDEXES = `
  CREATE INDEX IF NOT EXISTS folders_user ON folders(user_id, position);
  CREATE INDEX IF NOT EXISTS photos_user ON photos(user_id, id);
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
    this.db.exec(USERS_TABLE)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS folders (
        id INTEGER PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `)
    this.migratePhotos()
    this.db.exec(PHOTOS_TABLE)
    // Folders and photos belong to a person. A library from before
    // accounts keeps its rows with no owner until the first account is
    // made, which takes them (createUser).
    for (const table of ["folders", "photos"]) {
      const has = (
        this.db.prepare(`PRAGMA table_info(${table})`).all() as {
          name: string
        }[]
      ).some((column) => column.name === "user_id")
      if (!has)
        this.db.exec(
          `ALTER TABLE ${table} ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE`
        )
    }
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
    this.ownerIndexes()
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
        (!folders.includes("position") ||
          !folders.includes("color") ||
          !folders.includes("user_id"))) ||
      (photos.length > 0 &&
        (!photos.includes("hash") || !photos.includes("user_id")))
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

  private ownerIndexes() {
    this.db.exec(OWNER_INDEXES)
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

  // ---- People -------------------------------------------------------

  /** How many accounts there are. */
  userCount(): number {
    return (
      this.db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }
    ).n
  }

  user(id: number): User | null {
    const row = this.db
      .prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`)
      .get(id) as UserRow | undefined
    return row ? toUser(row) : null
  }

  /** The account and its stored password hash, by username (any case). */
  login(username: string): { user: User; password: string } | null {
    const row = this.db
      .prepare(`SELECT ${USER_COLUMNS}, password FROM users WHERE username = ?`)
      .get(username) as (UserRow & { password: string }) | undefined
    return row ? { user: toUser(row), password: row.password } : null
  }

  /**
   * Make an account. `password` is already hashed (server/auth.ts). The
   * first account also takes everything saved before accounts existed.
   * Null when the username is taken.
   */
  createUser(
    username: string,
    password: string,
    displayName = username,
    now = Date.now()
  ): User | null {
    if (this.login(username)) return null
    this.db.exec("BEGIN")
    try {
      const { lastInsertRowid } = this.db
        .prepare(
          "INSERT INTO users (username, password, display_name, created_at) VALUES (?, ?, ?, ?)"
        )
        .run(username, password, displayName, now)
      const id = Number(lastInsertRowid)
      if (this.userCount() === 1) {
        this.db
          .prepare("UPDATE folders SET user_id = ? WHERE user_id IS NULL")
          .run(id)
        this.db
          .prepare("UPDATE photos SET user_id = ? WHERE user_id IS NULL")
          .run(id)
      }
      this.db.exec("COMMIT")
      return this.user(id)
    } catch (error) {
      this.db.exec("ROLLBACK")
      throw error
    }
  }

  /** Change a person's display name and/or settings. */
  updateUser(
    id: number,
    change: { displayName?: string; settings?: Settings }
  ): User | null {
    if (change.displayName !== undefined)
      this.db
        .prepare("UPDATE users SET display_name = ? WHERE id = ?")
        .run(change.displayName, id)
    if (change.settings !== undefined)
      this.db
        .prepare("UPDATE users SET settings = ? WHERE id = ?")
        .run(JSON.stringify(cleanSettings(change.settings)), id)
    return this.user(id)
  }

  /** Store a new password hash. */
  setPassword(id: number, password: string) {
    this.db
      .prepare("UPDATE users SET password = ? WHERE id = ?")
      .run(password, id)
  }

  /** Set the profile photo, or clear it with null. */
  setAvatar(
    id: number,
    avatar: { data: Uint8Array; type: string } | null,
    now = Date.now()
  ): User | null {
    this.db
      .prepare(
        "UPDATE users SET avatar = ?, avatar_type = ?, avatar_at = ? WHERE id = ?"
      )
      .run(avatar?.data ?? null, avatar?.type ?? null, avatar ? now : null, id)
    return this.user(id)
  }

  avatar(id: number): { data: Uint8Array; type: string } | null {
    const row = this.db
      .prepare("SELECT avatar, avatar_type FROM users WHERE id = ?")
      .get(id) as
      { avatar: Uint8Array | null; avatar_type: string | null } | undefined
    return row?.avatar
      ? { data: row.avatar, type: row.avatar_type ?? "image/jpeg" }
      : null
  }

  // ---- Sessions -----------------------------------------------------

  /** Remember a sign-in. `token` is the hash of the cookie's secret. */
  createSession(
    userId: number,
    token: string,
    expiresAt: number,
    now = Date.now()
  ) {
    this.db
      .prepare(
        "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)"
      )
      .run(token, userId, now, expiresAt)
  }

  /** Who is signed in with this token, if it is current. */
  sessionUser(token: string, now = Date.now()): User | null {
    const row = this.db
      .prepare("SELECT user_id, expires_at FROM sessions WHERE token = ?")
      .get(token) as { user_id: number; expires_at: number } | undefined
    if (!row) return null
    if (row.expires_at <= now) {
      this.deleteSession(token)
      return null
    }
    return this.user(row.user_id)
  }

  deleteSession(token: string) {
    this.db.prepare("DELETE FROM sessions WHERE token = ?").run(token)
  }

  /** Sign a person out everywhere, except the session `keep`. */
  deleteSessionsFor(userId: number, keep?: string) {
    this.db
      .prepare("DELETE FROM sessions WHERE user_id = ? AND token != ?")
      .run(userId, keep ?? "")
  }

  /** Drop sessions that have run out. */
  pruneSessions(now = Date.now()) {
    this.db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now)
  }

  /** One person's view of the library: their folders and photos only. */
  forUser(userId: number): UserLibrary {
    return new UserLibrary(this.db, userId)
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

/**
 * One person's part of the library. Every query carries their id, so
 * nothing here can read or change another person's folders or photos;
 * a folder id or photo id of someone else's simply is not found.
 */
export class UserLibrary {
  private readonly db: DatabaseSync
  readonly userId: number

  constructor(db: DatabaseSync, userId: number) {
    this.db = db
    this.userId = userId
  }

  folders(): Folder[] {
    const rows = this.db
      .prepare(
        `SELECT f.id, f.name, f.color, f.created_at AS createdAt,
                COUNT(p.id) AS count, MAX(p.id) AS cover
         FROM folders f LEFT JOIN photos p ON p.folder_id = f.id
         WHERE f.user_id = ?
         GROUP BY f.id ORDER BY f.position, f.id`
      )
      .all(this.userId) as Omit<Folder, "previews">[]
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
        `INSERT INTO folders (user_id, name, created_at, position, color)
         VALUES (?, ?, ?,
           (SELECT COALESCE(MAX(position), 0) + 1 FROM folders WHERE user_id = ?), ?)`
      )
      // New folders take the next colour of the background's palette.
      .run(
        this.userId,
        name,
        now,
        this.userId,
        COLOR_NAMES[this.folders().length % 5]
      )
    return this.folder(Number(lastInsertRowid))!
  }

  /** Change a folder's colour. */
  setFolderColor(id: number, color: ColorName): Folder | null {
    this.db
      .prepare("UPDATE folders SET color = ? WHERE id = ? AND user_id = ?")
      .run(color, id, this.userId)
    return this.folder(id)
  }

  renameFolder(id: number, name: string): Folder | null {
    this.db
      .prepare("UPDATE folders SET name = ? WHERE id = ? AND user_id = ?")
      .run(name, id, this.userId)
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
      "UPDATE folders SET position = ? WHERE id = ? AND user_id = ?"
    )
    this.db.exec("BEGIN")
    try {
      ids.forEach((id, index) => update.run(index + 1, id, this.userId))
      this.db.exec("COMMIT")
    } catch (error) {
      this.db.exec("ROLLBACK")
      throw error
    }
    return true
  }

  /**
   * Delete a folder. Its photos are kept and go back to the Images queue.
   * (Only the owner's folder: the WHERE says so.)
   * False if there was no such folder.
   */
  deleteFolder(id: number): boolean {
    return (
      this.db
        .prepare("DELETE FROM folders WHERE id = ? AND user_id = ?")
        .run(id, this.userId).changes > 0
    )
  }

  /** Every photo, newest first, or only one folder's. */
  photos(folderId?: number): Photo[] {
    const rows = (
      folderId === undefined
        ? this.db
            .prepare(
              `SELECT ${PHOTO_COLUMNS} FROM photos WHERE user_id = ? ORDER BY id DESC`
            )
            .all(this.userId)
        : this.db
            .prepare(
              `SELECT ${PHOTO_COLUMNS} FROM photos
               WHERE user_id = ? AND folder_id = ? ORDER BY id DESC`
            )
            .all(this.userId, folderId)
    ) as PhotoRow[]
    return rows.map(toPhoto)
  }

  photo(id: number): Photo | null {
    const row = this.db
      .prepare(
        `SELECT ${PHOTO_COLUMNS} FROM photos WHERE id = ? AND user_id = ?`
      )
      .get(id, this.userId) as PhotoRow | undefined
    return row ? toPhoto(row) : null
  }

  /** A saved photo whose bytes or original have one of these hashes. */
  findByHash(...hashes: string[]): Photo | null {
    const marks = hashes.map(() => "?").join(", ")
    const row = this.db
      .prepare(
        `SELECT ${PHOTO_COLUMNS} FROM photos
         WHERE user_id = ? AND (hash IN (${marks}) OR source_hash IN (${marks}))
         LIMIT 1`
      )
      .get(this.userId, ...hashes, ...hashes) as PhotoRow | undefined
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
           (user_id, folder_id, name, type, bytes, edited, created_at, hash,
            source_hash, data, thumb)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        this.userId,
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
      .prepare(
        `SELECT ${column} AS bytes FROM photos WHERE id = ? AND user_id = ?`
      )
      .get(id, this.userId) as { bytes: Uint8Array } | undefined
    return row?.bytes ?? null
  }

  /** Rename a photo, or move it to another folder or (null) the queue. */
  updatePhoto(
    id: number,
    change: { name?: string; folderId?: number | null }
  ): Photo | null {
    if (change.name !== undefined)
      this.db
        .prepare("UPDATE photos SET name = ? WHERE id = ? AND user_id = ?")
        .run(change.name, id, this.userId)
    if (change.folderId !== undefined)
      this.db
        .prepare("UPDATE photos SET folder_id = ? WHERE id = ? AND user_id = ?")
        .run(change.folderId, id, this.userId)
    return this.photo(id)
  }

  deletePhoto(id: number): boolean {
    return (
      this.db
        .prepare("DELETE FROM photos WHERE id = ? AND user_id = ?")
        .run(id, this.userId).changes > 0
    )
  }
}
