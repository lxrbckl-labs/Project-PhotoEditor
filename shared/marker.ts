import { crc32 } from "./crc32.ts"

/**
 * The mark Photo Editor puts into every picture it saves, so the library
 * can refuse photos that were never edited here. In a PNG it is a `tEXt`
 * chunk with the keyword "PhotoEditor"; in a JPEG a comment (COM) segment
 * that starts with "PhotoEditor" and a zero byte. Either way the text after
 * that is JSON describing the edit. Shared by the app (which stamps every
 * picture it exports, and refuses to edit a stamped one again) and the
 * server (which only lets stamped pictures into the library).
 *
 * This keeps unedited photos out; it is not proof. The edit runs in the
 * browser, so someone who reads this code could stamp a photo themselves.
 */

export const MARK = "PhotoEditor"

export type Stamp = {
  v: number
  /** The look the picture was rendered with. */
  look: unknown
  /** When it was rendered, as an ISO date. */
  at: string
}

const encoder = new TextEncoder()

function stampBytes(stamp: Stamp): Uint8Array {
  const text = encoder.encode(`${MARK}\0${JSON.stringify(stamp)}`)
  return text
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function uint32(value: number): Uint8Array {
  const out = new Uint8Array(4)
  new DataView(out.buffer).setUint32(0, value)
  return out
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** Insert a tEXt chunk just before the PNG's closing IEND chunk. */
function stampPng(
  bytes: Uint8Array,
  payload: Uint8Array
): Uint8Array<ArrayBuffer> {
  const iend = bytes.length - 12
  const typeAndData = concat(encoder.encode("tEXt"), payload)
  const chunk = concat(
    uint32(payload.length),
    typeAndData,
    uint32(crc32(typeAndData))
  )
  return concat(bytes.subarray(0, iend), chunk, bytes.subarray(iend))
}

/** Insert a comment segment right after the JPEG's start-of-image marker. */
function stampJpeg(
  bytes: Uint8Array,
  payload: Uint8Array
): Uint8Array<ArrayBuffer> {
  if (payload.length > 0xffff - 2) throw new Error("The stamp is too long.")
  const length = payload.length + 2
  const segment = concat(
    new Uint8Array([0xff, 0xfe, length >> 8, length & 0xff]),
    payload
  )
  return concat(bytes.subarray(0, 2), segment, bytes.subarray(2))
}

/** The picture with Photo Editor's mark added. PNG and JPEG only. */
export async function addStamp(image: Blob, look: unknown): Promise<Blob> {
  const bytes = new Uint8Array(await image.arrayBuffer())
  const payload = stampBytes({ v: 1, look, at: new Date().toISOString() })
  const isPng = PNG_SIGNATURE.every((value, index) => bytes[index] === value)
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8
  if (!isPng && !isJpeg) throw new Error("Only PNG and JPEG can be stamped.")
  const stamped = isPng ? stampPng(bytes, payload) : stampJpeg(bytes, payload)
  return new Blob([stamped], { type: image.type })
}

// Reading the mark back.

const PREFIX = new TextEncoder().encode(`${MARK}\0`)

function startsWithPrefix(bytes: Uint8Array): boolean {
  return (
    bytes.length >= PREFIX.length &&
    PREFIX.every((value, index) => bytes[index] === value)
  )
}

function parse(bytes: Uint8Array): Stamp | null {
  try {
    const value: unknown = JSON.parse(
      new TextDecoder().decode(bytes.subarray(PREFIX.length))
    )
    if (value && typeof value === "object" && "v" in value)
      return value as Stamp
  } catch {
    // Not our JSON.
  }
  return null
}

function readPng(bytes: Uint8Array): Stamp | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 8
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset)
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8))
    const data = bytes.subarray(offset + 8, offset + 8 + length)
    if (type === "tEXt" && startsWithPrefix(data)) return parse(data)
    if (type === "IEND") break
    offset += 12 + length
  }
  return null
}

function readJpeg(bytes: Uint8Array): Stamp | null {
  let offset = 2
  while (offset + 4 <= bytes.length && bytes[offset] === 0xff) {
    const marker = bytes[offset + 1]
    // Start of scan: the image data follows, and no more segments we want.
    if (marker === 0xda || marker === 0xd9) break
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3]
    const data = bytes.subarray(offset + 4, offset + 2 + length)
    if (marker === 0xfe && startsWithPrefix(data)) return parse(data)
    offset += 2 + length
  }
  return null
}

/** Photo Editor's mark in a PNG or JPEG, or null if it has none. */
export function readStamp(bytes: Uint8Array): Stamp | null {
  if (PNG_SIGNATURE.every((value, index) => bytes[index] === value))
    return readPng(bytes)
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return readJpeg(bytes)
  return null
}
