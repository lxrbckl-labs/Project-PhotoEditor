import { copyFileSync, mkdirSync, readdirSync, rmSync } from "node:fs"
import { join } from "node:path"

import type { Library } from "./library.ts"

/**
 * Backups of the library, into each backup folder:
 *
 *   photoeditor.db             the latest copy, rewritten after every change
 *   snapshots/photoeditor-<UTC time>.db
 *                              restore points: at most one an hour, every one
 *                              from the last two days, then the last of each
 *                              day for a month
 *
 * Every copy is checked before it is kept (Library.backupTo). To restore,
 * see "The library" in CLAUDE.md.
 */

export const LATEST = "photoeditor.db"
export const SNAPSHOTS = "snapshots"

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

/** How often a new restore point is made, at most. */
export const SNAPSHOT_EVERY = HOUR
/** Every restore point this recent is kept. */
export const KEEP_ALL_FOR = 2 * DAY
/** Older than KEEP_ALL_FOR, one per day is kept until this age. */
export const KEEP_DAILY_FOR = 30 * DAY

/** A restore point's file name for a moment: photoeditor-20261211-075310.db. */
export function snapshotName(date: Date): string {
  const stamp = date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace("T", "-")
    .slice(0, 15)
  return `photoeditor-${stamp}.db`
}

/** The moment in a restore point's name, or null if it is not one. */
export function snapshotTime(name: string): number | null {
  const match =
    /^photoeditor-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.db$/.exec(name)
  if (!match) return null
  const [, y, mo, d, h, mi, s] = match.map(Number)
  return Date.UTC(y, mo - 1, d, h, mi, s)
}

/**
 * Which restore points to let go: none from the last KEEP_ALL_FOR; before
 * that all but the newest of each UTC day; and everything older than
 * KEEP_DAILY_FOR. Names that are not restore points are never touched.
 */
export function snapshotsToDrop(names: string[], now: number): string[] {
  const dated = names
    .map((name) => ({ name, time: snapshotTime(name) }))
    .filter(
      (entry): entry is { name: string; time: number } => entry.time !== null
    )
    .sort((a, b) => b.time - a.time)
  const keptDays = new Set<string>()
  const drop: string[] = []
  for (const { name, time } of dated) {
    const age = now - time
    if (age < KEEP_ALL_FOR) continue
    const day = new Date(time).toISOString().slice(0, 10)
    if (age < KEEP_DAILY_FOR && !keptDays.has(day)) {
      keptDays.add(day)
      continue
    }
    drop.push(name)
  }
  return drop
}

/** Write the latest copy into `dir`, and a restore point when one is due. */
export function writeBackup(library: Library, dir: string, now = Date.now()) {
  const latest = join(dir, LATEST)
  library.backupTo(latest)
  const snapshots = join(dir, SNAPSHOTS)
  mkdirSync(snapshots, { recursive: true })
  const names = readdirSync(snapshots)
  const newest = Math.max(
    -Infinity,
    ...names.map((name) => snapshotTime(name) ?? -Infinity)
  )
  if (now - newest >= SNAPSHOT_EVERY)
    copyFileSync(latest, join(snapshots, snapshotName(new Date(now))))
  for (const name of snapshotsToDrop(readdirSync(snapshots), now))
    rmSync(join(snapshots, name), { force: true })
}

/**
 * Debounced backup: after the library changes, wait for `delayMs` of quiet
 * and then back it up into each folder in `dirs`. A failed backup is logged
 * and tried again on the next change. `flush` backs up at once if one is
 * pending, for shutdown.
 */
export function backupScheduler(
  library: Library,
  dirs: string[],
  delayMs = 30_000
): { schedule: () => void; flush: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null
  const run = () => {
    timer = null
    for (const dir of dirs) {
      try {
        writeBackup(library, dir)
      } catch (error) {
        console.error(`Backup to ${dir} failed:`, error)
      }
    }
    library.checkpoint()
  }
  return {
    schedule() {
      if (dirs.length === 0) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(run, delayMs)
      timer.unref?.()
    },
    flush() {
      if (!timer) return
      clearTimeout(timer)
      run()
    },
  }
}
