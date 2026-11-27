/** Most pixels we keep. Above this, phones run out of canvas memory. */
const MAX_AREA = 16_000_000

let cachedMaxSide: number | null = null

/** The longest side the graphics card accepts as a texture. */
export function maxTextureSide(): number {
  if (cachedMaxSide !== null) return cachedMaxSide
  const gl = document.createElement("canvas").getContext("webgl2")
  const limit = gl ? (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) : 4096
  cachedMaxSide = Math.min(limit, 8192)
  return cachedMaxSide
}

/**
 * Decode a photo, turned the right way up, and scale it down only if it is
 * larger than the device can handle. Throws if the browser cannot read it.
 */
export async function loadImage(file: Blob): Promise<ImageBitmap> {
  const bitmap = await createImageBitmap(file, {
    imageOrientation: "from-image",
  })
  const maxSide = maxTextureSide()
  const scale = Math.min(
    1,
    maxSide / bitmap.width,
    maxSide / bitmap.height,
    Math.sqrt(MAX_AREA / (bitmap.width * bitmap.height))
  )
  if (scale >= 1) return bitmap

  const resized = await createImageBitmap(bitmap, {
    resizeWidth: Math.floor(bitmap.width * scale),
    resizeHeight: Math.floor(bitmap.height * scale),
    resizeQuality: "high",
  })
  bitmap.close()
  return resized
}

/** Hand a blob to the browser as a download. */
export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
