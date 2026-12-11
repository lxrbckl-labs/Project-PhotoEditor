/** How a saved photo is encoded, chosen by the Quality slider. */
export type Format = {
  /** MIME type handed to canvas.toBlob. */
  type: "image/png" | "image/jpeg"
  /** File extension, without the dot. */
  ext: "png" | "jpg"
  /** Encoder quality from 0 to 1, for lossy formats only. */
  quality?: number
  /** Short name for buttons. */
  label: "PNG" | "JPG"
}

export const MIN_QUALITY = 10
export const MAX_QUALITY = 100

/**
 * The format for a Quality setting in percent. 100 is a lossless PNG, the
 * largest file. Anything lower is a JPEG at that quality: smaller files, with
 * more loss the further down the slider goes.
 */
export function formatFor(percent: number): Format {
  const value = clampQuality(percent)
  if (value >= MAX_QUALITY)
    return { type: "image/png", ext: "png", label: "PNG" }
  return { type: "image/jpeg", ext: "jpg", quality: value / 100, label: "JPG" }
}

/** Keep a Quality setting a whole number in range. Bad input means lossless. */
export function clampQuality(percent: number): number {
  if (!Number.isFinite(percent)) return MAX_QUALITY
  return Math.min(MAX_QUALITY, Math.max(MIN_QUALITY, Math.round(percent)))
}

/** A byte count for people: "840 KB", "3.2 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
