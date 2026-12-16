/** Crop maths. Everything is in image pixels, with y growing downward. */

export type Rect = { x: number; y: number; w: number; h: number }
export type Size = { w: number; h: number }

export type Handle = "move" | "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw"

/** Smallest crop side in image pixels. */
export const MIN_SIDE = 16

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max)

/**
 * The largest centred rectangle of the given width over height ratio that
 * fits the image. A null ratio means the whole image.
 */
export function fitRatio(image: Size, ratio: number | null): Rect {
  if (ratio === null) return { x: 0, y: 0, w: image.w, h: image.h }
  let w = image.w
  let h = w / ratio
  if (h > image.h) {
    h = image.h
    w = h * ratio
  }
  return { x: (image.w - w) / 2, y: (image.h - h) / 2, w, h }
}

/**
 * Where the crop ends up after dragging `handle` by (dx, dy) from `start`.
 * The result always stays inside the image. With a ratio the shape is kept
 * and only corner handles and move make sense; edge handles return `start`.
 */
export function applyDrag(
  start: Rect,
  handle: Handle,
  dx: number,
  dy: number,
  image: Size,
  ratio: number | null
): Rect {
  if (handle === "move") {
    return {
      ...start,
      x: clamp(start.x + dx, 0, image.w - start.w),
      y: clamp(start.y + dy, 0, image.h - start.h),
    }
  }

  const west = handle.includes("w")
  const east = handle.includes("e")
  const north = handle.includes("n")
  const south = handle.includes("s")

  if (ratio === null) {
    let left = start.x
    let right = start.x + start.w
    let top = start.y
    let bottom = start.y + start.h
    const minW = Math.min(MIN_SIDE, image.w)
    const minH = Math.min(MIN_SIDE, image.h)
    if (west) left = clamp(left + dx, 0, right - minW)
    if (east) right = clamp(right + dx, left + minW, image.w)
    if (north) top = clamp(top + dy, 0, bottom - minH)
    if (south) bottom = clamp(bottom + dy, top + minH, image.h)
    return { x: left, y: top, w: right - left, h: bottom - top }
  }

  // Ratio locked: only corners resize. The opposite corner stays put.
  if (!(west || east) || !(north || south)) return start

  const anchorX = west ? start.x + start.w : start.x
  const anchorY = north ? start.y + start.h : start.y
  const wantW = start.w + (west ? -dx : dx)
  const wantH = start.h + (north ? -dy : dy)
  const roomW = west ? anchorX : image.w - anchorX
  const roomH = north ? anchorY : image.h - anchorY

  // Follow whichever direction the pointer moved further, then fit the room.
  const byX = wantW
  const byY = wantH * ratio
  const want = Math.abs(byX - start.w) >= Math.abs(byY - start.w) ? byX : byY
  const maxW = Math.min(roomW, roomH * ratio)
  const minW = Math.min(Math.max(MIN_SIDE, MIN_SIDE * ratio), maxW)
  const w = clamp(want, minW, maxW)
  const h = w / ratio

  return {
    x: west ? anchorX - w : anchorX,
    y: north ? anchorY - h : anchorY,
    w,
    h,
  }
}

/** Snap a crop to whole pixels inside the image, for export. */
export function toPixels(crop: Rect, image: Size): Rect {
  const x = clamp(Math.round(crop.x), 0, image.w - 1)
  const y = clamp(Math.round(crop.y), 0, image.h - 1)
  const w = clamp(Math.round(crop.w), 1, image.w - x)
  const h = clamp(Math.round(crop.h), 1, image.h - y)
  return { x, y, w, h }
}

/** The smallest a picture can be shrunk to. */
export const MIN_SCALE = 0.5

/** The sizes a picture can be saved at, in the order a tap steps through. */
export const SCALES = [1, 0.9, 0.8] as const

/** A size written as a ratio of saved to full size: 1:1, 9:10, 4:5. */
export function scaleLabel(scale: number): string {
  const tenths = Math.round(scale * 10)
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
  const d = gcd(tenths, 10) || 1
  return `${tenths / d}:${10 / d}`
}

/** The size after `scale` in the cycle: the next smaller one, then back to full. */
export function nextScale(scale: number): number {
  return SCALES.find((step) => step < scale - 1e-6) ?? 1
}

/** The size an image of `size` comes out at when shrunk to `scale`. */
export function scaledSize(size: Size, scale: number): Size {
  const s = clamp(scale, MIN_SCALE, 1)
  return {
    w: Math.max(1, Math.round(size.w * s)),
    h: Math.max(1, Math.round(size.h * s)),
  }
}
