/**
 * A minimal zip writer. Files are stored without compression, which is the
 * right choice for PNGs (already compressed) and keeps this to one page.
 * Limits: under 4 GB in total and under 65,536 files.
 */

export type ZipEntry = { name: string; data: Blob }

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/** The CRC-32 checksum zip uses. */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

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
