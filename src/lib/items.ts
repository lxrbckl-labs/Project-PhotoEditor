import { fitRatio, toPixels, type Rect, type Size } from "./crop"
import { loadImage } from "./image"
import { addStamp } from "../../shared/marker.ts"
import { hashFile } from "./library"
import { randomLook, type Look } from "./look"
import { Renderer } from "./renderer"
import { uniqueNames, zip } from "./zip"
import type { Format } from "./format"

/** The crop shapes on offer. A null ratio is a free crop. */
/** The crop shapes. Every picture has one: there is no free crop. */
export const RATIOS: { key: string; label: string; ratio: number }[] = [
  { key: "1:1", label: "1:1", ratio: 1 },
  { key: "4:5", label: "4:5", ratio: 4 / 5 },
  { key: "16:9", label: "16:9", ratio: 16 / 9 },
]

/** The shape a photo starts with: 4:5, the tallest a feed shows. */
export const DEFAULT_RATIO = RATIOS[1]

/**
 * One photo in the batch with everything chosen for it. The full size pixels
 * are not kept here: they are decoded from `file` when the photo is shown or
 * exported, so a large batch does not fill the device's memory.
 */
export type Item = {
  id: number
  name: string
  file: Blob
  /** Object URL of a small preview for the thumbnail strip. */
  thumb: string
  /** Size of the photo in image pixels, after any scaling on open. */
  size: Size
  look: Look
  enabled: boolean
  ratioKey: string
  crop: Rect
  /**
   * The size the picture is saved at, from MIN_SCALE to 1 of the crop: below
   * 1 the saved image has fewer pixels, with the glow laid on after.
   */
  scale: number
  /**
   * SHA-256 of the original file, to tell whether this picture is already
   * saved in the library. Missing where the browser cannot hash.
   */
  sourceHash?: string
}

const THUMB_SIDE = 160
let nextId = 1

async function thumbnail(bitmap: ImageBitmap): Promise<string> {
  const scale = THUMB_SIDE / Math.max(bitmap.width, bitmap.height)
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext("2d")
  if (!context) throw new Error("Could not create a thumbnail.")
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.8)
  )
  if (!blob) throw new Error("Could not create a thumbnail.")
  return URL.createObjectURL(blob)
}

/** Read a file into a batch item with a fresh random look. */
export async function createItem(file: File): Promise<Item> {
  const bitmap = await loadImage(file)
  try {
    const size = { w: bitmap.width, h: bitmap.height }
    return {
      id: nextId++,
      name: file.name,
      file,
      thumb: await thumbnail(bitmap),
      size,
      look: randomLook(),
      enabled: true,
      ratioKey: DEFAULT_RATIO.key,
      crop: fitRatio(size, DEFAULT_RATIO.ratio),
      scale: 1,
      sourceHash: (await hashFile(file)) ?? undefined,
    }
  } finally {
    bitmap.close()
  }
}

/** Rebuild a photo saved by the session store, with its edits kept. */
export async function restoreItem(
  stored: Omit<Item, "id" | "thumb" | "scale"> & { scale?: number }
): Promise<Item> {
  const bitmap = await loadImage(stored.file)
  try {
    // A photo kept from before free crops went away gets the default shape.
    const shaped = RATIOS.some((entry) => entry.key === stored.ratioKey)
    return {
      ...stored,
      ...(shaped
        ? {}
        : {
            ratioKey: DEFAULT_RATIO.key,
            crop: fitRatio(stored.size, DEFAULT_RATIO.ratio),
          }),
      // Kept from before pictures could shrink: full size.
      scale: stored.scale ?? 1,
      id: nextId++,
      thumb: await thumbnail(bitmap),
      sourceHash:
        stored.sourceHash ?? (await hashFile(stored.file)) ?? undefined,
    }
  } finally {
    bitmap.close()
  }
}

/** The file name a photo is saved under. */
export function exportName(item: Item, format: Format): string {
  const stem = item.name.replace(/\.[^.]+$/, "") || "photo"
  return `${stem}-PhotoEditor.${format.ext}`
}

/**
 * Render every item at full resolution in `format`, one at a time so memory
 * stays flat, and hand each result to `onEach` as it is ready. A result with
 * a look applied carries Photo Editor's mark (shared/marker.ts), so it is
 * never edited twice and is allowed into the library.
 */
export async function renderEach(
  items: Item[],
  format: Format,
  onEach: (item: Item, data: Blob, index: number) => Promise<void> | void
): Promise<void> {
  const renderer = new Renderer(document.createElement("canvas"))
  try {
    for (const [index, item] of items.entries()) {
      const bitmap = await loadImage(item.file)
      try {
        renderer.setImage(bitmap)
      } finally {
        bitmap.close()
      }
      const rendered = await renderer.exportImage(
        item.look,
        item.enabled,
        renderer.prepare(toPixels(item.crop, item.size), item.scale),
        format
      )
      // Only a picture with a look applied is ours, so only that is stamped.
      const data = item.enabled ? await addStamp(rendered, item.look) : rendered
      await onEach(item, data, index)
    }
  } finally {
    renderer.destroy()
  }
}

/**
 * Render every item at full resolution in `format` and pack them into one zip.
 * `onProgress` gets the number finished.
 */
export async function exportAll(
  items: Item[],
  format: Format,
  onProgress: (done: number) => void
): Promise<Blob> {
  const names = uniqueNames(items.map((item) => exportName(item, format)))
  const entries: { name: string; data: Blob }[] = []
  await renderEach(items, format, (_item, data, index) => {
    entries.push({ name: names[index], data })
    onProgress(index + 1)
  })
  return await zip(entries)
}
