// Crop a profile photo: drag the photo to place it inside the circle, zoom
// with a pinch, the slider or the mouse wheel, then save just what's inside
// as a 512 x 512 square. Ported from Project-HSPA's AvatarCrop. With
// `cover` it crops a wide 3:1 cover photo instead, saved at 1500 x 500.

import { MinusIcon, PlusIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Slider } from "@/components/ui/slider"
import { cn } from "@/lib/utils"

const MAX_ZOOM = 4

/** The two crops: a round profile photo and a wide cover photo. */
const SHAPES = {
  avatar: { aspect: 1, out: { w: 512, h: 512 }, max: 320, round: true },
  cover: { aspect: 3, out: { w: 1500, h: 500 }, max: 352, round: false },
} as const

type Picture = {
  url: string
  bitmap: ImageBitmap
  width: number
  height: number
}

export function AvatarCrop({
  file,
  cover = false,
  onCancel,
  onDone,
}: {
  file: File
  /** Crop a wide cover photo rather than a round profile photo. */
  cover?: boolean
  onCancel: () => void
  onDone: (picture: Blob) => void
}) {
  const [picture, setPicture] = useState<Picture | null>(null)
  const [problem, setProblem] = useState("")
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const shape = SHAPES[cover ? "cover" : "avatar"]
  /** The crop frame's width; its height follows from the shape. */
  const [size, setSize] = useState(280)
  const tall = size / shape.aspect
  const frame = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ distance: number; zoom: number } | null>(null)

  // Read the photo the right way up (phones store a rotation alongside the pixels).
  useEffect(() => {
    let url = ""
    let bitmap: ImageBitmap | null = null
    createImageBitmap(file, { imageOrientation: "from-image" })
      .then((decoded) => {
        bitmap = decoded
        url = URL.createObjectURL(file)
        setPicture({
          url,
          bitmap: decoded,
          width: decoded.width,
          height: decoded.height,
        })
      })
      .catch(() => setProblem("That photo can't be read here. Try another."))
    return () => {
      if (url) URL.revokeObjectURL(url)
      bitmap?.close()
    }
  }, [file])

  // The circle is as wide as the dialog allows, up to 320px.
  useEffect(() => {
    const el = frame.current
    if (!el) return
    const observer = new ResizeObserver(() =>
      setSize(Math.min(shape.max, el.clientWidth))
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [shape.max])

  // At zoom 1 the photo just covers the circle; the circle never shows past the photo's edge.
  const base = picture
    ? Math.max(size / picture.width, tall / picture.height)
    : 1
  const shownWidth = picture ? picture.width * base * zoom : size
  const shownHeight = picture ? picture.height * base * zoom : tall
  const clamp = (x: number, y: number, z = zoom) => {
    const w = picture ? picture.width * base * z : size
    const h = picture ? picture.height * base * z : tall
    const mx = Math.max(0, (w - size) / 2)
    const my = Math.max(0, (h - tall) / 2)
    return {
      x: Math.min(mx, Math.max(-mx, x)),
      y: Math.min(my, Math.max(-my, y)),
    }
  }
  const zoomTo = (next: number) => {
    const z = Math.min(MAX_ZOOM, Math.max(1, next))
    setZoom(z)
    setOffset((o) => clamp(o.x, o.y, z))
  }

  function onPointerDown(event: React.PointerEvent) {
    event.currentTarget.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    })
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      pinch.current = { distance: Math.hypot(a.x - b.x, a.y - b.y), zoom }
    }
  }
  function onPointerMove(event: React.PointerEvent) {
    const last = pointers.current.get(event.pointerId)
    if (!last) return
    pointers.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    })
    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()]
      zoomTo(
        (pinch.current.zoom * Math.hypot(a.x - b.x, a.y - b.y)) /
          pinch.current.distance
      )
      return
    }
    const dx = event.clientX - last.x
    const dy = event.clientY - last.y
    setOffset((o) => clamp(o.x + dx, o.y + dy))
  }
  function onPointerUp(event: React.PointerEvent) {
    pointers.current.delete(event.pointerId)
    if (pointers.current.size < 2) pinch.current = null
  }

  async function save() {
    if (!picture) return
    const scale = base * zoom
    // Where the circle's square sits on the original photo.
    const left = size / 2 + offset.x - shownWidth / 2
    const top = tall / 2 + offset.y - shownHeight / 2
    const sx = -left / scale
    const sy = -top / scale
    const canvas = document.createElement("canvas")
    canvas.width = shape.out.w
    canvas.height = shape.out.h
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(
      picture.bitmap,
      sx,
      sy,
      size / scale,
      tall / scale,
      0,
      0,
      shape.out.w,
      shape.out.h
    )
    const blob = await new Promise<Blob | null>((done) =>
      canvas.toBlob(done, "image/jpeg", 0.9)
    )
    if (blob) onDone(blob)
    else setProblem("That didn't work. Try again.")
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent
        className="max-w-[calc(100vw-1rem)] sm:max-w-sm"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>
            {cover ? "Crop your cover" : "Crop your photo"}
          </DialogTitle>
          <DialogDescription>
            Drag to place it. Pinch, scroll or use the slider to zoom.
          </DialogDescription>
        </DialogHeader>

        <div ref={frame} className="flex w-full justify-center">
          <div
            role="img"
            aria-label="The photo inside the crop circle"
            className="relative cursor-grab touch-none overflow-hidden rounded-2xl bg-muted select-none active:cursor-grabbing"
            style={{ width: size, height: tall }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onWheel={(event) =>
              zoomTo(zoom * (event.deltaY < 0 ? 1.08 : 1 / 1.08))
            }
          >
            {picture && (
              <img
                src={picture.url}
                alt=""
                draggable={false}
                className="pointer-events-none absolute max-w-none"
                style={{
                  width: shownWidth,
                  height: shownHeight,
                  left: size / 2 + offset.x - shownWidth / 2,
                  top: tall / 2 + offset.y - shownHeight / 2,
                }}
              />
            )}
            {/* Everything outside the circle is dimmed; the circle is what will be kept. */}
            <div
              aria-hidden="true"
              className={cn(
                "pointer-events-none absolute inset-0",
                shape.round ? "rounded-full" : "rounded-xl"
              )}
              style={{
                boxShadow: `0 0 0 ${size}px color-mix(in oklab, var(--background) 72%, transparent)`,
                outline: "2px solid var(--foreground)",
              }}
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-8"
            aria-label="Zoom out"
            disabled={zoom <= 1}
            onClick={() => zoomTo(zoom / 1.25)}
          >
            <MinusIcon />
          </Button>
          <Slider
            min={1}
            max={MAX_ZOOM}
            step={0.01}
            value={[zoom]}
            onValueChange={([value]) => zoomTo(value ?? zoom)}
            aria-label="Zoom"
            className="flex-1"
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-8"
            aria-label="Zoom in"
            disabled={zoom >= MAX_ZOOM}
            onClick={() => zoomTo(zoom * 1.25)}
          >
            <PlusIcon />
          </Button>
        </div>

        {problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            className="flex-1"
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button
            type="button"
            className="flex-1"
            disabled={!picture}
            onClick={() => void save()}
          >
            Save
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
