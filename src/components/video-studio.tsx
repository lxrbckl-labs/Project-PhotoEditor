import * as React from "react"
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  ImagePlusIcon,
  Music2Icon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  TimerIcon,
  Volume2Icon,
  VolumeXIcon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"

import type { Prompt } from "@/components/prompt-dialog"
import {
  ActionBar,
  ActionButton,
  ActionDivider,
  ActionSpacer,
  ActionText,
  barSliderClass,
} from "@/components/ui/action-bar"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import {
  CompilationPlayer,
  imageThumb,
  loadPhoto,
  loadVideo,
  videoExtension,
  videoThumb,
} from "@/lib/compilation"
import { download } from "@/lib/image"
import { dropHandlers } from "@/lib/upload"
import { cn } from "@/lib/utils"
import {
  clock,
  nextPhotoSeconds,
  parseYouTube,
  SHAPES,
  timeline,
  type Clip,
  type ShapeKey,
} from "@/lib/video"
import {
  loadYouTube,
  YT_BUFFERING,
  YT_PLAYING,
  type YouTubePlayer,
} from "@/lib/youtube"

let nextId = 1

/** The shape after `key`, round and round. */
function nextShape(key: ShapeKey): ShapeKey {
  const at = SHAPES.findIndex((each) => each.key === key)
  return SHAPES[(at + 1) % SHAPES.length].key
}

/**
 * How far YouTube may wander from the compilation before it is pulled back.
 * Every pull is a seek, and a seek stops YouTube while it loads again, so
 * pulling too eagerly makes it stop and start over and over.
 */
const DRIFT_SECONDS = 1
/** After a pull, how long YouTube gets to settle before the next check. */
const SETTLE_MS = 3000

/** Largest size at which `size` fits `space`, keeping its shape. */
function contain(
  size: { w: number; h: number },
  space: { w: number; h: number }
) {
  const scale = Math.min(space.w / size.w, space.h / size.h)
  return {
    w: Math.max(1, Math.floor(size.w * scale)),
    h: Math.max(1, Math.floor(size.h * scale)),
  }
}

/**
 * The Video tab: photos and video clips played one after another as one
 * compilation, with a YouTube video as the soundtrack while you watch, and
 * a Download that records the compilation (without YouTube) as a video file.
 */
export function VideoStudio({
  onPrompt,
  avatarAtBottom = false,
  active = true,
}: {
  onPrompt: (prompt: Prompt) => void
  /** False while the Photos tab is showing: everything stops, nothing is lost. */
  active?: boolean
  /** The profile photo sits at the bottom of the screen. */
  avatarAtBottom?: boolean
}) {
  const [clips, setClips] = React.useState<Clip[]>([])
  // Each clip's loaded pixels, by id: one map for the life of the tab.
  const [media] = React.useState(
    () => new Map<number, ImageBitmap | HTMLVideoElement>()
  )
  const [selectedId, setSelectedId] = React.useState<number | null>(null)
  const [photoSeconds, setPhotoSeconds] = React.useState(3)
  const [shapeKey, setShapeKey] = React.useState<ShapeKey>("9:16")
  const [sound, setSound] = React.useState(false)
  const [youtube, setYoutube] = React.useState<{
    id: string
    start: number
  } | null>(null)
  const [time, setTime] = React.useState(0)
  const [playing, setPlaying] = React.useState(false)
  const [adding, setAdding] = React.useState(0)
  const [recording, setRecording] = React.useState<number | null>(null)
  const [dropping, setDropping] = React.useState(false)

  const shape = SHAPES.find((each) => each.key === shapeKey)!
  const total = timeline(clips, photoSeconds).total
  const hasVideo = clips.some((clip) => clip.kind === "video")

  const inputRef = React.useRef<HTMLInputElement>(null)
  const stageRef = React.useRef<HTMLDivElement>(null)
  const canvasRef = React.useRef<HTMLCanvasElement>(null)
  const playerRef = React.useRef<CompilationPlayer | null>(null)
  const ytBox = React.useRef<HTMLDivElement>(null)
  const ytRef = React.useRef<YouTubePlayer | null>(null)
  const ytReady = React.useRef(false)
  const ytSeekedAt = React.useRef(0)
  const [box, setBox] = React.useState<{ w: number; h: number } | null>(null)

  // One player for the canvas, for as long as the tab is open.
  React.useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const player = new CompilationPlayer(canvas)
    player.onTime = setTime
    player.onEnd = () => {
      setPlaying(false)
      // The soundtrack stops with the video.
      if (ytReady.current) ytRef.current?.pauseVideo()
    }
    playerRef.current = player
    return () => {
      player.dispose()
      playerRef.current = null
    }
  }, [])

  // Let go of every file when the tab closes.
  const clipsRef = React.useRef(clips)
  React.useEffect(() => {
    clipsRef.current = clips
  }, [clips])
  React.useEffect(
    () => () => {
      for (const clip of clipsRef.current) {
        URL.revokeObjectURL(clip.url)
        URL.revokeObjectURL(clip.thumb)
      }
    },
    []
  )

  React.useEffect(() => {
    playerRef.current?.setClips(clips, media)
  }, [clips, media])
  React.useEffect(() => {
    playerRef.current?.setPhotoSeconds(photoSeconds)
  }, [photoSeconds])
  React.useEffect(() => {
    playerRef.current?.setSound(sound)
  }, [sound])

  // Keep the preview as large as the stage allows, in the chosen shape.
  React.useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const measure = () => {
      const style = getComputedStyle(stage)
      setBox(
        contain(shape, {
          w:
            stage.clientWidth -
            parseFloat(style.paddingLeft) -
            parseFloat(style.paddingRight),
          h:
            stage.clientHeight -
            parseFloat(style.paddingTop) -
            parseFloat(style.paddingBottom),
        })
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [shape])

  React.useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !box) return
    const density = window.devicePixelRatio || 1
    canvas.width = Math.min(shape.w, Math.round(box.w * density))
    canvas.height = Math.min(shape.h, Math.round(box.h * density))
    playerRef.current?.redraw()
  }, [box, shape])

  // The YouTube soundtrack: a small player in the corner, made when a link
  // is added and thrown away when it is removed.
  React.useEffect(() => {
    const host = ytBox.current
    if (!youtube || !host) return
    let cancelled = false
    const slot = document.createElement("div")
    host.append(slot)
    ytReady.current = false
    loadYouTube()
      .then((api) => {
        if (cancelled) return
        ytRef.current = new api.Player(slot, {
          videoId: youtube.id,
          width: "100%",
          height: "100%",
          playerVars: {
            start: Math.floor(youtube.start),
            playsinline: 1,
            controls: 0,
            rel: 0,
            modestbranding: 1,
          },
          events: {
            onReady: () => {
              ytReady.current = true
            },
            onError: () =>
              toast.error("That YouTube video can't be played here."),
          },
        })
      })
      .catch((error) => toast.error(error.message))
    return () => {
      cancelled = true
      ytRef.current?.destroy()
      ytRef.current = null
      ytReady.current = false
      host.replaceChildren()
    }
  }, [youtube])

  /** Where YouTube should be for compilation time `seconds`. */
  const ytAt = React.useCallback(
    (seconds: number) => (youtube?.start ?? 0) + seconds,
    [youtube]
  )

  // While playing, keep YouTube with the compilation.
  React.useEffect(() => {
    if (!playing || recording !== null) return
    const timer = setInterval(() => {
      const yt = ytRef.current
      const player = playerRef.current
      if (!yt || !ytReady.current || !player) return
      const state = yt.getPlayerState()
      // Loading, or just pulled into place: leave it be.
      if (state === YT_BUFFERING) return
      if (performance.now() - ytSeekedAt.current < SETTLE_MS) return
      const want = ytAt(player.current)
      if (Math.abs(yt.getCurrentTime() - want) > DRIFT_SECONDS) {
        yt.seekTo(want, true)
        ytSeekedAt.current = performance.now()
      }
      if (state !== YT_PLAYING) yt.playVideo()
    }, 1000)
    return () => clearInterval(timer)
  }, [playing, recording, ytAt])

  const play = () => {
    const player = playerRef.current
    if (!player || clips.length === 0) return
    player.play()
    setPlaying(true)
    const yt = ytRef.current
    if (yt && ytReady.current) {
      // Straight from the tap, so a phone allows YouTube's sound.
      yt.seekTo(ytAt(player.current), true)
      ytSeekedAt.current = performance.now()
      yt.playVideo()
    }
  }

  const pause = () => {
    playerRef.current?.pause()
    setPlaying(false)
    if (ytReady.current) ytRef.current?.pauseVideo()
  }

  const seek = (seconds: number) => {
    playerRef.current?.seek(seconds)
    if (ytReady.current) {
      ytRef.current?.seekTo(ytAt(seconds), true)
      ytSeekedAt.current = performance.now()
    }
  }

  // Going over to Photos stops the video and its soundtrack.
  const [wasActive, setWasActive] = React.useState(active)
  if (active !== wasActive) {
    setWasActive(active)
    if (!active) setPlaying(false)
  }
  React.useEffect(() => {
    if (active) return
    playerRef.current?.pause()
    if (ytReady.current) ytRef.current?.pauseVideo()
  }, [active])

  // Leaving the tab mid-play stops YouTube too.
  React.useEffect(() => () => ytRef.current?.pauseVideo(), [])

  const add = async (files: File[]) => {
    const usable = files.filter(
      (file) => file.type.startsWith("image/") || file.type.startsWith("video/")
    )
    if (usable.length < files.length)
      toast.error("Only photos and videos can go in a video.")
    if (usable.length === 0) return
    setAdding((count) => count + usable.length)
    for (const file of usable) {
      const id = nextId++
      const url = URL.createObjectURL(file)
      try {
        if (file.type.startsWith("video/")) {
          const video = await loadVideo(url)
          const thumb = await videoThumb(video)
          media.set(id, video)
          setClips((list) => [
            ...list,
            {
              id,
              kind: "video",
              name: file.name,
              url,
              thumb,
              length: Number.isFinite(video.duration) ? video.duration : 5,
              w: video.videoWidth,
              h: video.videoHeight,
            },
          ])
        } else {
          const bitmap = await loadPhoto(file)
          const thumb = await imageThumb(bitmap)
          media.set(id, bitmap)
          setClips((list) => [
            ...list,
            {
              id,
              kind: "image",
              name: file.name,
              url,
              thumb,
              length: 0,
              w: bitmap.width,
              h: bitmap.height,
            },
          ])
        }
      } catch (error) {
        URL.revokeObjectURL(url)
        toast.error(
          `${file.name}: ${error instanceof Error ? error.message : "couldn't be opened."}`
        )
      } finally {
        setAdding((count) => count - 1)
      }
    }
  }

  const remove = (id: number) => {
    const clip = clips.find((each) => each.id === id)
    if (!clip) return
    const item = media.get(id)
    if (item instanceof ImageBitmap) item.close()
    if (item instanceof HTMLVideoElement) {
      item.pause()
      item.removeAttribute("src")
      item.load()
    }
    media.delete(id)
    URL.revokeObjectURL(clip.url)
    URL.revokeObjectURL(clip.thumb)
    setClips((list) => list.filter((each) => each.id !== id))
    if (selectedId === id) setSelectedId(null)
  }

  /** Move a clip one place earlier (-1) or later (1). */
  const move = (id: number, by: -1 | 1) =>
    setClips((list) => {
      const from = list.findIndex((each) => each.id === id)
      const to = from + by
      if (from < 0 || to < 0 || to >= list.length) return list
      const next = [...list]
      ;[next[from], next[to]] = [next[to], next[from]]
      return next
    })

  const askYouTube = () =>
    onPrompt({
      title: "YouTube soundtrack",
      description:
        "Paste a YouTube link. It plays under your video while you watch it here; it isn't part of the downloaded file.",
      initial: youtube ? `https://youtu.be/${youtube.id}` : "",
      placeholder: "https://youtu.be/…",
      confirm: youtube ? "Change" : "Add",
      onConfirm: (value) => {
        const found = parseYouTube(value)
        if (!found) {
          toast.error("That isn't a YouTube link.")
          return
        }
        pause()
        setYoutube(found)
        // With a soundtrack, the clips' own sound would talk over it.
        setSound(false)
      },
    })

  const record = async () => {
    if (recording !== null || clips.length === 0) return
    if (typeof MediaRecorder === "undefined") {
      toast.error("This browser can't make video files.")
      return
    }
    if (ytReady.current) ytRef.current?.pauseVideo()
    setPlaying(false)
    setRecording(0)
    const progress = toast.loading("Making your video… keep this tab open.", {
      duration: Infinity,
    })
    try {
      const blob = await playerRef.current!.recordAll(shape, (done) =>
        setRecording(done)
      )
      toast.dismiss(progress)
      await download(blob, `PhotoEditor-video.${videoExtension(blob.type)}`)
    } catch (error) {
      toast.dismiss(progress)
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setRecording(null)
      setPlaying(false)
    }
  }

  const pick = () => inputRef.current?.click()
  const busy = recording !== null

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      {...dropHandlers((files) => void add(files), setDropping)}
      data-testid="video-studio"
    >
      <div
        ref={stageRef}
        className="relative flex min-h-0 flex-1 items-center justify-center p-4 sm:p-8"
      >
        <div
          className={cn(
            "relative shrink-0 overflow-hidden rounded-xl bg-black ring-1 ring-input",
            dropping && "ring-2 ring-ring"
          )}
          style={box ? { width: box.w, height: box.h } : undefined}
        >
          <canvas
            ref={canvasRef}
            className="block size-full"
            data-testid="video-preview"
            onClick={() => (playing ? pause() : play())}
          />
          {clips.length === 0 && (
            <button
              type="button"
              onClick={pick}
              className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="video-empty"
            >
              <span className="flex size-12 items-center justify-center rounded-full bg-muted">
                {adding > 0 ? (
                  <span className="size-5 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent" />
                ) : (
                  <ImagePlusIcon className="size-5 text-muted-foreground" />
                )}
              </span>
              <span className="text-base font-medium">
                {adding > 0 ? "Opening…" : "Add photos and videos"}
              </span>
            </button>
          )}
          {/* YouTube's own player, small in the corner: it has to stay
              visible to play. */}
          <div
            ref={ytBox}
            className={cn(
              "absolute right-2 bottom-2 h-[90px] w-40 overflow-hidden rounded-lg bg-black shadow-lg ring-1 ring-white/20 sm:h-28 sm:w-[200px]",
              !youtube && "hidden"
            )}
            data-testid="youtube-player"
          />
        </div>
      </div>

      <div
        className={cn(
          "flex flex-col gap-2 px-3 pt-1",
          // Room under the strip for the profile photo when it sits at the
          // bottom of a narrow screen.
          avatarAtBottom ? "pb-14 md:pb-2" : "pb-2"
        )}
      >
        {/* The timeline: drag to any moment. */}
        <div className="mx-auto flex w-full max-w-6xl items-center gap-3 px-1">
          <Slider
            className={cn("flex-1", barSliderClass)}
            min={0}
            max={Math.max(total, 0.01)}
            step={0.01}
            value={[Math.min(time, total)]}
            disabled={clips.length === 0 || busy}
            onValueChange={([value]) => seek(value)}
            aria-label="Position in the video"
          />
        </div>
        {/* One bar: playing it, then making it. */}
        <div className="mx-auto flex w-full max-w-6xl">
          <ActionBar
            label="Video controls"
            wordsAt="late"
            className="min-w-0 flex-1"
          >
            <ActionButton
              iconOnly
              icon={playing ? <PauseIcon /> : <PlayIcon />}
              label={playing ? "Pause" : "Play"}
              disabled={clips.length === 0 || busy}
              onClick={() => (playing ? pause() : play())}
              data-testid="video-play"
            />
            <ActionText className="tabular-nums" data-testid="video-time">
              {clock(time)}
              {/* The length too, where there is room for it. */}
              <span className="hidden @md:inline"> / {clock(total)}</span>
            </ActionText>
            <ActionDivider />
            {/* The video's shape: each tap steps to the next, like Size in
                the editor. */}
            <ActionButton
              wordOnly
              icon={null}
              label={shapeKey}
              title={`${shapeKey} video. Tap for ${nextShape(shapeKey)}.`}
              aria-label={`Video shape: ${shapeKey}`}
              disabled={busy}
              onClick={() => setShapeKey(nextShape(shapeKey))}
              className="min-w-11 text-[13px] tabular-nums"
              data-testid="video-shape"
            />
            <ActionDivider />
            <ActionButton
              icon={<TimerIcon />}
              label={`${photoSeconds}s per photo`}
              title={`Each photo shows for ${photoSeconds} seconds. Tap for ${nextPhotoSeconds(photoSeconds)}.`}
              disabled={busy}
              onClick={() => setPhotoSeconds(nextPhotoSeconds(photoSeconds))}
              data-testid="photo-seconds"
            >
              <span className="text-[13px] tabular-nums @7xl:hidden">
                {photoSeconds}s
              </span>
            </ActionButton>
            {hasVideo && (
              <ActionButton
                icon={sound ? <Volume2Icon /> : <VolumeXIcon />}
                label={sound ? "Clip sound on" : "Clip sound off"}
                pressed={sound}
                disabled={busy}
                onClick={() => setSound(!sound)}
              />
            )}
            <ActionButton
              icon={<Music2Icon />}
              label={youtube ? "Soundtrack" : "Add soundtrack"}
              title={
                youtube
                  ? "YouTube soundtrack on. Tap to change or remove it."
                  : "Add a YouTube video as the soundtrack"
              }
              pressed={youtube !== null}
              disabled={busy}
              onClick={askYouTube}
              data-testid="soundtrack"
            />
            {youtube && (
              <ActionButton
                iconOnly
                icon={<XIcon />}
                label="Remove soundtrack"
                disabled={busy}
                onClick={() => {
                  pause()
                  setYoutube(null)
                }}
              />
            )}
            <ActionSpacer />
            <ActionDivider />
            <ActionButton
              primary
              icon={<DownloadIcon />}
              label={
                recording !== null
                  ? `Making… ${Math.round(recording * 100)}%`
                  : "Download"
              }
              title="Record your photos and clips as one video file (without the YouTube soundtrack)"
              disabled={clips.length === 0 || busy}
              onClick={() => void record()}
              data-testid="video-download"
            />
          </ActionBar>
        </div>

        {/* The clips, in order: tap one to jump to it. */}
        <div
          className="mx-auto no-scrollbar flex w-full max-w-6xl gap-2 overflow-x-auto overscroll-none rounded-xl border border-input bg-input/30 p-2 backdrop-blur-[10px] backdrop-grayscale"
          data-testid="clips"
        >
          {clips.map((clip, index) => {
            const start = timeline(clips, photoSeconds).starts[index]
            const selected = clip.id === selectedId
            return (
              <div key={clip.id} className="group relative shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(clip.id)
                    seek(start)
                  }}
                  aria-label={`${clip.name}, at ${clock(start)}`}
                  aria-current={selected}
                  disabled={busy}
                  className={cn(
                    "relative block size-14 overflow-hidden rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    selected
                      ? "ring-2 ring-primary"
                      : "opacity-70 ring-1 ring-border hover:opacity-100"
                  )}
                >
                  <img
                    src={clip.thumb}
                    alt=""
                    draggable={false}
                    className="size-full object-cover"
                  />
                  {clip.kind === "video" && (
                    <span className="absolute right-0.5 bottom-0.5 rounded bg-black/70 px-1 text-[10px] leading-4 text-white tabular-nums">
                      {clock(clip.length)}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => remove(clip.id)}
                  aria-label={`Remove ${clip.name}`}
                  disabled={busy}
                  className={cn(
                    "absolute -top-1.5 -left-1.5 flex size-5 items-center justify-center rounded-full bg-secondary text-secondary-foreground shadow ring-1 ring-border transition-opacity outline-none focus-visible:opacity-100",
                    selected
                      ? "opacity-100"
                      : "opacity-0 group-hover:opacity-100"
                  )}
                >
                  <XIcon className="size-3" />
                </button>
                {selected && clips.length > 1 && (
                  <div className="absolute inset-x-0 -bottom-1 flex justify-between px-0.5">
                    <Button
                      size="icon"
                      variant="secondary"
                      className="size-5 rounded-full"
                      disabled={index === 0 || busy}
                      onClick={() => move(clip.id, -1)}
                      aria-label="Move earlier"
                    >
                      <ChevronLeftIcon className="size-3" />
                    </Button>
                    <Button
                      size="icon"
                      variant="secondary"
                      className="size-5 rounded-full"
                      disabled={index === clips.length - 1 || busy}
                      onClick={() => move(clip.id, 1)}
                      aria-label="Move later"
                    >
                      <ChevronRightIcon className="size-3" />
                    </Button>
                  </div>
                )}
              </div>
            )
          })}
          <button
            type="button"
            onClick={pick}
            disabled={busy}
            aria-label="Add photos and videos"
            className="flex size-14 shrink-0 items-center justify-center rounded-lg border border-dashed border-input text-muted-foreground outline-none hover:border-muted-foreground/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="add-clips"
          >
            <PlusIcon className="size-5" />
          </button>
        </div>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        className="hidden"
        data-testid="clip-input"
        onChange={(event) => {
          void add([...(event.target.files ?? [])])
          event.target.value = ""
        }}
      />
    </div>
  )
}
