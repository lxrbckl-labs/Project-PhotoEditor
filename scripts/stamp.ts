/**
 * Give pictures edited before Photo Editor started marking its exports the
 * same mark (shared/marker.ts), so the editor refuses to edit them again and
 * the library accepts them into folders.
 *
 *   pnpm stamp [--dry-run] <file or folder>...
 *
 * Only the mark is added: a comment segment in a JPEG, a text chunk in a
 * PNG. The pixels are untouched. Each file is rewritten through a temporary
 * file and keeps its modified date. Files already marked, and files that
 * are not PNG or JPEG, are left alone. Folders are read one level deep.
 */
import {
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { basename, dirname, join } from "node:path"

import { addStamp, readStamp } from "../shared/marker.ts"

const args = process.argv.slice(2)
const dryRun = args.includes("--dry-run")
const targets = args.filter((arg) => arg !== "--dry-run")

if (targets.length === 0) {
  console.error("Usage: pnpm stamp [--dry-run] <file or folder>...")
  process.exit(1)
}

const files = targets.flatMap((target) =>
  statSync(target).isDirectory()
    ? readdirSync(target)
        .filter((name) => !name.startsWith("."))
        .map((name) => join(target, name))
        .filter((path) => statSync(path).isFile())
    : [target]
)

const counts = { stamped: 0, already: 0, skipped: 0 }

for (const path of files) {
  const bytes = new Uint8Array(readFileSync(path))
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8
  if (!isPng && !isJpeg) {
    counts.skipped++
    console.log(`skip     ${path} (not PNG or JPEG)`)
    continue
  }
  if (readStamp(bytes)) {
    counts.already++
    console.log(`already  ${path}`)
    continue
  }
  counts.stamped++
  console.log(`${dryRun ? "would    " : "stamped  "}${path}`)
  if (dryRun) continue
  const stamped = await addStamp(
    new Blob([bytes], { type: isPng ? "image/png" : "image/jpeg" }),
    { backfilled: true }
  )
  const out = new Uint8Array(await stamped.arrayBuffer())
  if (!readStamp(out)) throw new Error(`The mark did not take in ${path}`)
  const { atime, mtime } = statSync(path)
  const temp = join(dirname(path), `.${basename(path)}.stamping`)
  writeFileSync(temp, out)
  renameSync(temp, path)
  utimesSync(path, atime, mtime)
}

console.log(
  `\n${dryRun ? "Would stamp" : "Stamped"} ${counts.stamped}, already marked ${counts.already}, skipped ${counts.skipped}.`
)
