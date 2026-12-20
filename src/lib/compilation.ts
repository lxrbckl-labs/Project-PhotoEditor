import { loadImage } from "./image"
import { clipLength, cover, frameAt, timeline, type Clip } from "./video"

/** A clip's pixels, ready to draw. */
type Media = ImageBitmap | HTMLVideoElement

/** How far a photo slowly zooms in over its time on screen. */
const DRIFT = 0.06

/** A video file loaded far enough to know its size and length. */
export async function loadVideo(url: string): Promise<HTMLVideoElement> {
  const video = await openVideo(url)
  // Some files (a browser's own recordings) don't say how long they are
  // until the end has been reached once: skip there and back to find out.
  if (!Number.isFinite(video.duration) || video.duration <= 0) {
    await new Promise<void>((done) => {
      const found = () => {
        if (!Number.isFinite(video.duration)) return
        video.removeEventListener("durationchange", found)
        done()
      }
      video.addEventListener("durationchange", found)
      video.currentTime = 1e9
      setTimeout(done, 3000)
    })
    await seekVideo(video, 0)
  }
  return video
}

function openVideo(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video")
    video.muted = true
    video.playsInline = true
    video.preload = "auto"
    video.crossOrigin = "anonymous"
    video.onloadeddata = () => resolve(video)
    video.onerror = () => reject(new Error("That video can't be played here."))
    video.src = url
    video.load()
  })
}

/** A small still from a video, a little way in, as a JPEG object URL. */
export async function videoThumb(video: HTMLVideoElement): Promise<string> {
  await seekVideo(video, Math.min(0.5, video.duration / 2 || 0))
  return stillOf(video, video.videoWidth, video.videoHeight)
}

/** A small still of a photo, as a JPEG object URL. */
export function imageThumb(bitmap: ImageBitmap): Promise<string> {
  return stillOf(bitmap, bitmap.width, bitmap.height)
}

async function stillOf(
  source: CanvasImageSource,
  w: number,
  h: number
): Promise<string> {
  const side = 160
  const scale = side / Math.max(w, h, 1)
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((done) =>
    canvas.toBlob(done, "image/jpeg", 0.8)
  )
  if (!blob) throw new Error("Could not make a thumbnail.")
  return URL.createObjectURL(blob)
}

function seekVideo(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((done) => {
    if (Math.abs(video.currentTime - time) < 0.01 && video.readyState >= 2)
      return done()
    const finish = () => {
      video.removeEventListener("seeked", finish)
      done()
    }
    video.addEventListener("seeked", finish)
    video.currentTime = time
  })
}

/** Decode a photo for drawing, turned the right way up. */
export function loadPhoto(file: Blob): Promise<ImageBitmap> {
  return loadImage(file)
}

/**
 * Plays a compilation onto a canvas: one clock for everything, photos
 * drifting slowly, each clip fading into the next, video clips kept in time
 * with the clock. While recording, every frame is also drawn at full size
 * onto a second canvas whose stream becomes the downloaded video.
 */
/** How long the clock waits on a video clip that won't move. */
const STALL_SECONDS = 1.5

export class CompilationPlayer {
  private clips: Clip[] = []
  private media = new Map<number, Media>()
  private photoSeconds = 3
  private time = 0
  private playing = false
  private frame = 0
  private last = 0
  /** How long the clock has waited on a video clip that isn't moving. */
  private waited = 0
  private sound = false
  private record: HTMLCanvasElement | null = null
  private audio: AudioContext | null = null
  private audioOut: MediaStreamAudioDestinationNode | null = null
  private sources = new Map<HTMLVideoElement, MediaElementAudioSourceNode>()
  private hooked = new WeakSet<HTMLVideoElement>()

  /** Told the time as it moves, and when the end is reached. */
  onTime: (seconds: number) => void = () => {}
  onEnd: () => void = () => {}

  private readonly canvas: HTMLCanvasElement

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
  }

  get total(): number {
    return timeline(this.clips, this.photoSeconds).total
  }
  get current(): number {
    return this.time
  }
  get isPlaying(): boolean {
    return this.playing
  }

  /** The clips, in order, with each one's loaded pixels. */
  setClips(clips: Clip[], media: Map<number, Media>) {
    this.clips = clips
    this.media = media
    // A paused video shows its new frame only once a jump has landed.
    for (const item of media.values()) {
      if (!(item instanceof HTMLVideoElement) || this.hooked.has(item)) continue
      this.hooked.add(item)
      item.addEventListener("seeked", () => {
        if (!this.playing) this.draw()
      })
      item.addEventListener("loadeddata", () => {
        if (!this.playing) this.draw()
      })
    }
    this.time = Math.min(this.time, this.total)
    this.syncVideos(this.playing, true)
    this.draw()
  }

  setPhotoSeconds(seconds: number) {
    this.photoSeconds = seconds
    this.time = Math.min(this.time, this.total)
    this.draw()
  }

  /** Whether video clips play their own sound. */
  setSound(on: boolean) {
    this.sound = on
    for (const media of this.media.values())
      if (media instanceof HTMLVideoElement) media.muted = !on
  }

  /** Redraw at the canvas's current size (after it is resized). */
  redraw() {
    this.draw()
  }

  play() {
    if (this.playing || this.clips.length === 0) return
    if (this.time >= this.total - 0.05) this.time = 0
    this.playing = true
    this.last = performance.now()
    this.waited = 0
    this.syncVideos(true, true)
    this.frame = requestAnimationFrame(this.tick)
  }

  pause() {
    this.playing = false
    cancelAnimationFrame(this.frame)
    this.syncVideos(false, true)
    this.draw()
  }

  seek(seconds: number) {
    this.time = Math.min(Math.max(0, seconds), this.total)
    this.waited = 0
    this.syncVideos(this.playing, true)
    this.draw()
    this.onTime(this.time)
  }

  /**
   * Play the whole compilation from the start onto a full-size canvas and
   * record it, sound included when video clips have it on. Takes as long as
   * the compilation runs. `onProgress` gets 0 to 1.
   */
  async recordAll(
    size: { w: number; h: number },
    onProgress: (done: number) => void
  ): Promise<Blob> {
    this.pause()
    const out = document.createElement("canvas")
    out.width = size.w
    out.height = size.h
    this.record = out
    const stream = out.captureStream(30)
    if (this.sound && this.hasVideo()) {
      for (const track of this.audioStream().getAudioTracks())
        stream.addTrack(track)
    }
    const type = pickType()
    const recorder = new MediaRecorder(stream, {
      ...(type ? { mimeType: type } : {}),
      videoBitsPerSecond: 10_000_000,
    })
    const chunks: Blob[] = []
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data)
    }
    const stopped = new Promise<void>(
      (done) => (recorder.onstop = () => done())
    )
    const total = this.total
    const onTime = this.onTime
    const onEnd = this.onEnd
    const finished = new Promise<void>((done) => {
      this.onTime = (seconds) => {
        onTime(seconds)
        onProgress(total > 0 ? seconds / total : 1)
      }
      this.onEnd = () => done()
    })
    try {
      this.seek(0)
      // Let the first frame land before the recording starts.
      await new Promise((done) => setTimeout(done, 120))
      recorder.start(250)
      this.play()
      await finished
      // A last moment so the final frame is in the file.
      await new Promise((done) => setTimeout(done, 150))
      recorder.stop()
      await stopped
    } finally {
      this.record = null
      this.onTime = onTime
      this.onEnd = onEnd
      for (const track of stream.getVideoTracks()) track.stop()
    }
    onEnd()
    return new Blob(chunks, { type: recorder.mimeType || type || "video/webm" })
  }

  /** Stop everything and let go of the clips' media. */
  dispose() {
    this.pause()
    void this.audio?.close()
  }

  private hasVideo() {
    return [...this.media.values()].some(
      (media) => media instanceof HTMLVideoElement
    )
  }

  /** The video clips' sound as a stream, still playing out loud as well. */
  private audioStream(): MediaStream {
    this.audio ??= new AudioContext()
    this.audioOut ??= this.audio.createMediaStreamDestination()
    for (const media of this.media.values()) {
      if (!(media instanceof HTMLVideoElement) || this.sources.has(media))
        continue
      // A video's sound can be taken only once; from then on it runs
      // through here, so send it to the speakers too.
      const source = this.audio.createMediaElementSource(media)
      source.connect(this.audioOut)
      source.connect(this.audio.destination)
      this.sources.set(media, source)
    }
    void this.audio.resume()
    return this.audioOut.stream
  }

  private tick = (now: number) => {
    if (!this.playing) return
    const dt = (now - this.last) / 1000
    this.last = now
    const at = frameAt(this.clips, this.photoSeconds, this.time)
    const clip = at ? this.clips[at.index] : null
    const media = clip ? this.media.get(clip.id) : undefined
    // A video clip on screen sets the clock, so picture and time never
    // drift. While it is still starting, loading or jumping, the clock
    // waits for it rather than running ahead, which would only make it jump
    // again and stall again. A video that won't move at all is given up on
    // after a moment, and one that has ended hands over to the clock.
    let align = false
    if (at && media instanceof HTMLVideoElement) {
      const start = timeline(this.clips, this.photoSeconds).starts[at.index]
      const ended =
        media.ended ||
        (Number.isFinite(media.duration) &&
          media.currentTime >= media.duration - 0.05)
      const moving = !media.paused && !media.seeking && media.readyState >= 3
      if (ended) {
        this.time += dt
        this.waited = 0
      } else if (moving) {
        this.time = Math.max(this.time, start + media.currentTime)
        this.waited = 0
      } else if ((this.waited += dt) > STALL_SECONDS) {
        this.time += dt
        align = Math.abs(start + media.currentTime - this.time) > 1
      }
    } else {
      this.time += dt
      this.waited = 0
    }
    if (this.time >= this.total) {
      this.time = this.total
      this.playing = false
      this.syncVideos(false, false)
      this.draw()
      this.onTime(this.time)
      this.onEnd()
      return
    }
    this.syncVideos(true, align)
    this.draw()
    this.onTime(this.time)
    this.frame = requestAnimationFrame(this.tick)
  }

  /**
   * Keep each video where the clock says: the one on screen at its place and
   * playing (while playing), the one fading in waiting at its start, and the
   * rest paused. The one on screen is moved to the clock's place only when
   * `align` is set (a jump, a start, a stop); while playing, the clock
   * follows it instead.
   */
  private syncVideos(play: boolean, align: boolean) {
    const at = frameAt(this.clips, this.photoSeconds, this.time)
    this.clips.forEach((clip, index) => {
      const media = this.media.get(clip.id)
      if (!(media instanceof HTMLVideoElement)) return
      media.muted = !this.sound
      if (at && index === at.index) {
        if (
          align &&
          Math.abs(media.currentTime - at.local) > 0.1 &&
          !media.seeking
        )
          media.currentTime = Math.min(at.local, media.duration || at.local)
        if (play && media.paused) void media.play().catch(() => {})
        if (!play && !media.paused) media.pause()
      } else {
        if (!media.paused) media.pause()
        const waiting = at && index === at.index + 1
        if (waiting && media.currentTime > 0.05 && !media.seeking)
          media.currentTime = 0
      }
    })
  }

  private draw() {
    this.paint(this.canvas)
    if (this.record) this.paint(this.record)
  }

  private paint(canvas: HTMLCanvasElement) {
    const context = canvas.getContext("2d")
    if (!context) return
    const { width: w, height: h } = canvas
    context.fillStyle = "#000"
    context.fillRect(0, 0, w, h)
    const at = frameAt(this.clips, this.photoSeconds, this.time)
    if (!at) return
    this.paintClip(context, w, h, at.index, at.local, 1)
    if (at.fade > 0) this.paintClip(context, w, h, at.index + 1, 0, at.fade)
  }

  private paintClip(
    context: CanvasRenderingContext2D,
    w: number,
    h: number,
    index: number,
    local: number,
    alpha: number
  ) {
    const clip = this.clips[index]
    const media = clip && this.media.get(clip.id)
    if (!clip || !media) return
    if (media instanceof HTMLVideoElement && media.readyState < 2) return
    const size =
      media instanceof HTMLVideoElement
        ? { w: media.videoWidth, h: media.videoHeight }
        : { w: media.width, h: media.height }
    const box = cover(size, { w, h })
    let zoom = 1
    if (clip.kind === "image") {
      const progress = local / clipLength(clip, this.photoSeconds)
      zoom = 1 + DRIFT * Math.min(1, Math.max(0, progress))
    }
    const zw = box.w * zoom
    const zh = box.h * zoom
    context.globalAlpha = alpha
    context.imageSmoothingQuality = "high"
    context.drawImage(
      media,
      box.x - (zw - box.w) / 2,
      box.y - (zh - box.h) / 2,
      zw,
      zh
    )
    context.globalAlpha = 1
  }
}

/** The best video format this browser can record: MP4 where it can. */
function pickType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined
  return [
    "video/mp4;codecs=avc1.640028,mp4a.40.2",
    "video/mp4;codecs=avc1,mp4a",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm",
  ].find((type) => MediaRecorder.isTypeSupported(type))
}

/** The file extension for a recorded video's type. */
export function videoExtension(type: string): string {
  return type.startsWith("video/mp4") ? "mp4" : "webm"
}
