import { toast } from "sonner"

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

/** True when the app runs from the dev server on this Mac itself. */
function onLocalDevServer() {
  return (
    import.meta.env.DEV &&
    ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)
  )
}

/**
 * Save a blob for the user.
 *
 * On the dev server at localhost the file is written straight into
 * ~/Downloads by the server (see `saveToDownloads` in vite.config.ts), because
 * Safari leaves in-page downloads stuck at "Zero KB — stopped". Everywhere
 * else it is a normal browser download through a data: URL.
 */
/** True on a touch device whose browser can share this picture as a file. */
function phoneShare(blob: Blob, filename: string): boolean {
  if (!window.matchMedia("(pointer: coarse)").matches) return false
  if (typeof navigator.canShare !== "function") return false
  try {
    return navigator.canShare({
      files: [new File([blob], filename, { type: blob.type })],
    })
  } catch {
    return false
  }
}

export async function download(blob: Blob, filename: string) {
  if (onLocalDevServer()) {
    const response = await fetch(
      `/__save?name=${encodeURIComponent(filename)}`,
      { method: "POST", body: blob }
    )
    if (!response.ok) throw new Error(`Saving failed (${response.status}).`)
    const { path } = (await response.json()) as { path: string }
    toast.success(`Saved to Downloads: ${path.split("/").pop()}`)
    return
  }

  // On a phone a download lands in Files. A picture handed to the share
  // sheet can go to Photos instead ("Save Image"): no web page may write to
  // Photos by itself, so that one tap is as close as it gets.
  if (/^(image|video)\//.test(blob.type) && phoneShare(blob, filename)) {
    const file = new File([blob], filename, { type: blob.type })
    try {
      await navigator.share({ files: [file] })
      return
    } catch (error) {
      // Closed the sheet: nothing more to do.
      if (error instanceof DOMException && error.name === "AbortError") return
      // Too long after the tap for Safari to open the sheet: offer a button,
      // whose own tap opens it.
      if (error instanceof DOMException && error.name === "NotAllowedError") {
        toast(
          blob.type.startsWith("video/")
            ? "Your video is ready"
            : "Your picture is ready",
          {
            duration: 15000,
            action: {
              label: "Save to Photos",
              onClick: () =>
                void navigator.share({ files: [file] }).catch(() => {}),
            },
          }
        )
        return
      }
      // Anything else: fall back to a normal download.
    }
  }

  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () =>
      reject(reader.error ?? new Error("Could not read the file."))
    reader.readAsDataURL(blob)
  })
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
}
