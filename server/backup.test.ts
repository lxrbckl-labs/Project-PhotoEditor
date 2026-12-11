import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { describe, expect, it } from "vitest"

import {
  LATEST,
  SNAPSHOTS,
  snapshotName,
  snapshotsToDrop,
  snapshotTime,
  writeBackup,
} from "./backup.ts"
import { Library } from "./library.ts"

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const NOW = Date.UTC(2026, 11, 11, 8, 0, 0)

describe("restore point names", () => {
  it("round-trip a moment, to the second, in UTC", () => {
    const name = snapshotName(new Date(Date.UTC(2026, 11, 11, 7, 53, 10, 999)))
    expect(name).toBe("photoeditor-20261211-075310.db")
    expect(snapshotTime(name)).toBe(Date.UTC(2026, 11, 11, 7, 53, 10))
    expect(snapshotTime("photoeditor.db")).toBeNull()
    expect(snapshotTime("notes.txt")).toBeNull()
  })
})

describe("snapshotsToDrop", () => {
  const at = (ms: number) => snapshotName(new Date(NOW - ms))

  it("keeps everything from the last two days", () => {
    const names = [at(HOUR), at(20 * HOUR), at(47 * HOUR)]
    expect(snapshotsToDrop(names, NOW)).toEqual([])
  })

  it("keeps the newest of each older day for a month, and drops the rest", () => {
    const sameDayNewer = at(3 * DAY + HOUR)
    const sameDayOlder = at(3 * DAY + 5 * HOUR)
    const ancient = at(40 * DAY)
    const drop = snapshotsToDrop(
      [sameDayOlder, ancient, sameDayNewer, "photoeditor.db", "readme.txt"],
      NOW
    )
    expect(drop.sort()).toEqual([ancient, sameDayOlder].sort())
  })
})

describe("writeBackup", () => {
  it("writes a checked copy and at most one restore point an hour", () => {
    const dir = mkdtempSync(join(tmpdir(), "photoeditor-"))
    const library = new Library(":memory:")
    try {
      library
        .forUser(library.createUser("alex", "hash")!.id)
        .createFolder("Trip")
      writeBackup(library, dir, NOW)
      writeBackup(library, dir, NOW + 10 * 60 * 1000)
      expect(readdirSync(join(dir, SNAPSHOTS))).toHaveLength(1)
      writeBackup(library, dir, NOW + HOUR)
      expect(readdirSync(join(dir, SNAPSHOTS))).toHaveLength(2)
      const copy = new DatabaseSync(join(dir, LATEST), { readOnly: true })
      expect(copy.prepare("SELECT name FROM folders").all()).toEqual([
        { name: "Trip" },
      ])
      copy.close()
      // An old restore point goes once a newer one exists.
      const stale = join(dir, SNAPSHOTS, snapshotName(new Date(NOW - 60 * DAY)))
      writeFileSync(stale, "")
      writeBackup(library, dir, NOW + 2 * HOUR)
      expect(existsSync(stale)).toBe(false)
    } finally {
      library.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("Library safety", () => {
  it("refuses to open a damaged file", () => {
    const dir = mkdtempSync(join(tmpdir(), "photoeditor-"))
    try {
      const path = join(dir, "photoeditor.db")
      const library = new Library(path)
      library
        .forUser(library.createUser("alex", "hash")!.id)
        .createFolder("Trip")
      library.close()
      // Overwrite the middle of the file with garbage.
      const db = new DatabaseSync(path)
      db.exec("PRAGMA journal_mode = DELETE")
      db.close()
      const bytes = readFileSync(path)
      bytes.fill(0x41, 100, bytes.length)
      writeFileSync(path, bytes)
      expect(() => new Library(path)).toThrow()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("keeps a copy before upgrading an older library", () => {
    const dir = mkdtempSync(join(tmpdir(), "photoeditor-"))
    try {
      const path = join(dir, "photoeditor.db")
      const old = new DatabaseSync(path)
      old.exec(
        "CREATE TABLE folders (id INTEGER PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL); INSERT INTO folders VALUES (1, 'Old', 0);"
      )
      old.close()
      new Library(path).close()
      const copies = readdirSync(dir).filter((name) =>
        name.startsWith("photoeditor-before-upgrade-")
      )
      expect(copies).toHaveLength(1)
      // A library already up to date makes no copy.
      new Library(path).close()
      expect(
        readdirSync(dir).filter((name) =>
          name.startsWith("photoeditor-before-upgrade-")
        )
      ).toHaveLength(1)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
