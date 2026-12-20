/**
 * The maths of a compilation: photos and video clips played one after
 * another, each fading into the next, with an optional YouTube video playing
 * underneath as the soundtrack.
 */

/** One photo or video clip in a compilation, in its place in the order. */
export type Clip = {
  id: number
  kind: "image" | "video"
  name: string
  /** Object URL of the file. */
  url: string
  /** Object URL of a small still for the strip. */
  thumb: string
  /** A video's own length in seconds; a photo's comes from the shared setting. */
  length: number
  /** Its pixel size. */
  w: number
  h: number
}

/** How long each photo shows, in the order a tap steps through. */
export const PHOTO_SECONDS = [3, 5, 2] as const

/** The next photo length after `seconds`. */
export function nextPhotoSeconds(seconds: number): number {
  const at = PHOTO_SECONDS.indexOf(seconds as (typeof PHOTO_SECONDS)[number])
  return PHOTO_SECONDS[(at + 1) % PHOTO_SECONDS.length]
}

/** How long one clip plays. */
export function clipLength(
  clip: Pick<Clip, "kind" | "length">,
  photoSeconds: number
): number {
  return clip.kind === "image" ? photoSeconds : Math.max(0.1, clip.length)
}

/** Where each clip starts, and the whole compilation's length. */
export function timeline(
  clips: Pick<Clip, "kind" | "length">[],
  photoSeconds: number
): { starts: number[]; total: number } {
  const starts: number[] = []
  let total = 0
  for (const clip of clips) {
    starts.push(total)
    total += clipLength(clip, photoSeconds)
  }
  return { starts, total }
}

/** How long one clip takes to fade into the next. */
export const FADE_SECONDS = 0.5

/**
 * What is on screen at time `t`: the clip playing, how far into it, and,
 * in the last moments of a clip, how far the next one has faded in (0 to 1).
 */
export function frameAt(
  clips: Pick<Clip, "kind" | "length">[],
  photoSeconds: number,
  t: number
): { index: number; local: number; fade: number } | null {
  if (clips.length === 0) return null
  const { starts, total } = timeline(clips, photoSeconds)
  const time = Math.min(Math.max(t, 0), Math.max(0, total - 1e-6))
  let index = starts.length - 1
  while (index > 0 && starts[index] > time) index--
  const local = time - starts[index]
  const length = clipLength(clips[index], photoSeconds)
  const fadeFor = Math.min(FADE_SECONDS, length / 2)
  const left = length - local
  const fade =
    index < clips.length - 1 && left < fadeFor ? 1 - left / fadeFor : 0
  return { index, local, fade }
}

/** A time as m:ss. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`
}

/**
 * The video id and start time (in seconds) in a YouTube link, or null when
 * it is not one. Takes watch, share (youtu.be), shorts, embed and music links.
 */
export function parseYouTube(
  raw: string
): { id: string; start: number } | null {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return null
  }
  const host = url.hostname.replace(/^(www|m|music)\./, "")
  let id: string | null = null
  if (host === "youtu.be") id = url.pathname.slice(1).split("/")[0]
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (url.pathname === "/watch") id = url.searchParams.get("v")
    else {
      const match = /^\/(?:shorts|embed|live|v)\/([^/?#]+)/.exec(url.pathname)
      id = match?.[1] ?? null
    }
  }
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) return null
  return {
    id,
    start: parseStart(
      url.searchParams.get("t") ?? url.searchParams.get("start")
    ),
  }
}

/** A YouTube start time: "90", "90s" or "1m30s", in seconds. */
function parseStart(raw: string | null): number {
  if (!raw) return 0
  if (/^\d+$/.test(raw)) return Number(raw)
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(raw)
  if (!match) return 0
  const [, h, m, s] = match
  return Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0)
}

/** The output shapes, as width over height, and their size in pixels. */
export const SHAPES = [
  { key: "9:16", w: 1080, h: 1920 },
  { key: "1:1", w: 1080, h: 1080 },
  { key: "16:9", w: 1920, h: 1080 },
] as const
export type ShapeKey = (typeof SHAPES)[number]["key"]

/**
 * Where a picture of `size` goes to fill a frame of `frame`, cropping what
 * spills over (cover), centred.
 */
export function cover(
  size: { w: number; h: number },
  frame: { w: number; h: number }
): { x: number; y: number; w: number; h: number } {
  const scale = Math.max(frame.w / size.w, frame.h / size.h)
  const w = size.w * scale
  const h = size.h * scale
  return { x: (frame.w - w) / 2, y: (frame.h - h) / 2, w, h }
}
