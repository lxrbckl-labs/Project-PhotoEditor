import * as React from "react"

import { applyDrag, type Handle, type Rect, type Size } from "@/lib/crop"
import { cn } from "@/lib/utils"

type CropOverlayProps = {
  /** Size of the photo in image pixels. */
  image: Size
  /** Current crop in image pixels. */
  crop: Rect
  /** Locked width over height, or null for free crop. */
  ratio: number | null
  onChange: (crop: Rect) => void
}

const CORNERS: { handle: Handle; className: string }[] = [
  { handle: "nw", className: "top-0 left-0 cursor-nwse-resize" },
  { handle: "ne", className: "top-0 right-0 cursor-nesw-resize" },
  { handle: "sw", className: "bottom-0 left-0 cursor-nesw-resize" },
  { handle: "se", className: "right-0 bottom-0 cursor-nwse-resize" },
]

const EDGES: { handle: Handle; className: string }[] = [
  { handle: "n", className: "inset-x-4 top-0 h-4 -translate-y-1/2 cursor-ns-resize" },
  { handle: "s", className: "inset-x-4 bottom-0 h-4 translate-y-1/2 cursor-ns-resize" },
  { handle: "w", className: "inset-y-4 left-0 w-4 -translate-x-1/2 cursor-ew-resize" },
  { handle: "e", className: "inset-y-4 right-0 w-4 translate-x-1/2 cursor-ew-resize" },
]

/**
 * The crop box drawn over the photo. It fills its parent, which must be the
 * same size as the displayed photo.
 */
export function CropOverlay({ image, crop, ratio, onChange }: CropOverlayProps) {
  const rootRef = React.useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = React.useState(false)
  const drag = React.useRef<{
    handle: Handle
    start: Rect
    x: number
    y: number
    scale: number
  } | null>(null)

  // Every grab point carries a data-handle; the crop box listens for all.
  const begin = (event: React.PointerEvent<HTMLDivElement>) => {
    const root = rootRef.current
    const grabbed = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-handle]"
    )
    if (!root || !grabbed || event.button !== 0) return
    const handle = grabbed.dataset.handle as Handle
    event.preventDefault()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // Capture is a nicety; the drag still works while over the box.
    }
    drag.current = {
      handle,
      start: crop,
      x: event.clientX,
      y: event.clientY,
      scale: image.w / root.clientWidth,
    }
    setDragging(true)
  }

  const move = (event: React.PointerEvent) => {
    const active = drag.current
    if (!active) return
    onChange(
      applyDrag(
        active.start,
        active.handle,
        (event.clientX - active.x) * active.scale,
        (event.clientY - active.y) * active.scale,
        image,
        ratio
      )
    )
  }

  const end = () => {
    drag.current = null
    setDragging(false)
  }

  const percent = (value: number, total: number) => `${(value / total) * 100}%`
  const position = {
    left: percent(crop.x, image.w),
    top: percent(crop.y, image.h),
    width: percent(crop.w, image.w),
    height: percent(crop.h, image.h),
  }

  return (
    <div
      ref={rootRef}
      className="absolute inset-0 touch-none select-none"
    >
      {/* Dims everything outside the crop. Clipped to the photo, unlike the
          handles, which may hang over its border. */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="absolute shadow-[0_0_0_9999px_rgba(0,0,0,0.6)]"
          style={position}
        />
      </div>
      <div
        data-testid="crop-box"
        className="absolute cursor-move outline outline-1 outline-white/90"
        style={position}
        data-handle="move"
        onPointerDown={begin}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      >
        <div
          className={cn(
            "pointer-events-none absolute inset-0 transition-opacity",
            dragging ? "opacity-100" : "opacity-0"
          )}
        >
          <div className="absolute inset-y-0 left-1/3 w-px bg-white/40" />
          <div className="absolute inset-y-0 left-2/3 w-px bg-white/40" />
          <div className="absolute inset-x-0 top-1/3 h-px bg-white/40" />
          <div className="absolute inset-x-0 top-2/3 h-px bg-white/40" />
        </div>

        {ratio === null &&
          EDGES.map(({ handle, className }) => (
            <div
              key={handle}
              data-handle={handle}
              className={cn("absolute", className)}
            />
          ))}

        {CORNERS.map(({ handle, className }) => (
          <div
            key={handle}
            data-handle={handle}
            className={cn(
              "absolute flex size-8 items-center justify-center",
              handle.includes("n") ? "-translate-y-1/2" : "translate-y-1/2",
              handle.includes("w") ? "-translate-x-1/2" : "translate-x-1/2",
              className
            )}
          >
            <div className="size-3 rounded-full bg-white shadow-sm ring-1 ring-black/30" />
          </div>
        ))}
      </div>
    </div>
  )
}
