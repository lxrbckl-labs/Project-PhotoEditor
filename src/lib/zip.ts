import { crc32 } from "../../shared/crc32.ts"

export { crc32 }

/**
 * A minimal zip writer. Files are stored without compression, which is the
 * right choice for PNGs (already compressed) and keeps this to one page.
 * Limits: under 4 GB in total and under 65,536 files.
 */

export type ZipEntry = { name: string; data: Blob }

/** Make names unique by adding -2, -3 and so on before the extension. */
export function uniqueNames(names: string[]): string[] {
  const seen = new Map<string, number>()
  const taken = new Set<string>()
  return names.map((name) => {
    let candidate = name
    while (taken.has(candidate)) {
      const count = (seen.get(name) ?? 1) + 1
      seen.set(name, count)
      const dot = name.lastIndexOf(".")
      candidate =
        dot > 0
          ? `${name.slice(0, dot)}-${count}${name.slice(dot)}`
          : `${name}-${count}`
    }
    taken.add(candidate)
    return candidate
  })
}

/** Pack the entries into one zip file. */
export async function zip(entries: ZipEntry[]): Promise<Blob> {
  const encoder = new TextEncoder()
  const parts: BlobPart[] = []
  const directory: Uint8Array<ArrayBuffer>[] = []
  let offset = 0

  for (const entry of entries) {
    const name = encoder.encode(entry.name)
    const size = entry.data.size
    const checksum = crc32(new Uint8Array(await entry.data.arrayBuffer()))

    const local = new Uint8Array(30 + name.length)
    const localView = new DataView(local.buffer)
    localView.setUint32(0, 0x04034b50, true) // local file header
    localView.setUint16(4, 20, true) // version needed
    localView.setUint16(6, 0x0800, true) // names are UTF-8
    localView.setUint16(8, 0, true) // stored, no compression
    localView.setUint32(14, checksum, true)
    localView.setUint32(18, size, true)
    localView.setUint32(22, size, true)
    localView.setUint16(26, name.length, true)
    local.set(name, 30)

    const central = new Uint8Array(46 + name.length)
    const centralView = new DataView(central.buffer)
    centralView.setUint32(0, 0x02014b50, true) // central directory header
    centralView.setUint16(4, 20, true) // version made by
    centralView.setUint16(6, 20, true) // version needed
    centralView.setUint16(8, 0x0800, true)
    centralView.setUint16(10, 0, true)
    centralView.setUint32(16, checksum, true)
    centralView.setUint32(20, size, true)
    centralView.setUint32(24, size, true)
    centralView.setUint16(28, name.length, true)
    centralView.setUint32(42, offset, true) // where the local header starts
    central.set(name, 46)

    parts.push(local, entry.data)
    directory.push(central)
    offset += local.length + size
  }

  const directorySize = directory.reduce((sum, part) => sum + part.length, 0)
  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)
  endView.setUint32(0, 0x06054b50, true) // end of central directory
  endView.setUint16(8, entries.length, true)
  endView.setUint16(10, entries.length, true)
  endView.setUint32(12, directorySize, true)
  endView.setUint32(16, offset, true)

  return new Blob([...parts, ...directory, end], { type: "application/zip" })
}

/**
 * Read the files out of a zip: ours (stored) and ones made by other tools
 * (deflated, as Finder's "Compress" makes them). Folders and the extra files
 * macOS adds (__MACOSX, .DS_Store) are left out. Each file's checksum is
 * checked, so a damaged archive is refused rather than half read.
 */
export async function unzip(archive: Blob): Promise<ZipEntry[]> {
  const bytes = new Uint8Array(await archive.arrayBuffer())
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const broken = () => new Error("That zip file is damaged or not a zip.")

  // The end record sits in the last 22 bytes, plus up to 64 KB of comment.
  let end = -1
  for (
    let at = bytes.length - 22;
    at >= Math.max(0, bytes.length - 65_557);
    at--
  ) {
    if (view.getUint32(at, true) === 0x06054b50) {
      end = at
      break
    }
  }
  if (end < 0) throw broken()
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)

  const decoder = new TextDecoder()
  const entries: ZipEntry[] = []
  for (let index = 0; index < count; index++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50)
      throw broken()
    const method = view.getUint16(at + 10, true)
    const checksum = view.getUint32(at + 16, true)
    const packed = view.getUint32(at + 20, true)
    const nameLength = view.getUint16(at + 28, true)
    const extraLength = view.getUint16(at + 30, true)
    const commentLength = view.getUint16(at + 32, true)
    const local = view.getUint32(at + 42, true)
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength))
    at += 46 + nameLength + extraLength + commentLength

    const skip =
      name.endsWith("/") ||
      name.startsWith("__MACOSX/") ||
      name.split("/").pop()!.startsWith("._") ||
      name.endsWith(".DS_Store")
    if (skip) continue

    if (view.getUint32(local, true) !== 0x04034b50) throw broken()
    const start =
      local +
      30 +
      view.getUint16(local + 26, true) +
      view.getUint16(local + 28, true)
    if (start + packed > bytes.length) throw broken()
    const raw = bytes.slice(start, start + packed)
    let data: Uint8Array<ArrayBuffer>
    if (method === 0) data = raw
    else if (method === 8)
      data = new Uint8Array(
        await new Response(
          new Blob([raw])
            .stream()
            .pipeThrough(new DecompressionStream("deflate-raw"))
        ).arrayBuffer()
      )
    else throw new Error(`“${name}” is packed in a way this cannot read.`)
    if (crc32(data) !== checksum) throw broken()
    entries.push({ name, data: new Blob([data]) })
  }
  return entries
}
