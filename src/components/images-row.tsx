import * as React from "react"

import { thumbUrl, type Photo } from "@/lib/library"
import {
  photoDragHandlers,
  usePhotoDrag,
  type DropTarget,
} from "@/lib/photo-drag"
import { cn } from "@/lib/utils"
import { originOf, type Origin } from "@/components/photo-dialog"

/**
 * The Images queue: saved pictures that are in no folder, newest first, in
 * one row that scrolls sideways (a mouse wheel scrolls it too).
 */
export function ImagesRow({
  photos,
  onSelect,
  onFile,
}: {
  photos: Photo[]
  /** Open a photo; `from` is where its thumbnail is, to open out of it. */
  onSelect: (photo: Photo, from: Origin) => void
  /** Hold and drag a photo onto a folder (or Images) to file it there. */
  onFile: (photo: Photo, target: Exclude<DropTarget, null>) => void
}) {
  const rowRef = React.useRef<HTMLDivElement>(null)
  const held = usePhotoDrag()?.photoId ?? null

  React.useEffect(() => {
    const row = rowRef.current
    if (!row) return
    const wheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
      const max = row.scrollWidth - row.clientWidth
      if (max <= 0) return
      if (row.scrollLeft <= 0 && event.deltaY < 0) return
      if (row.scrollLeft >= max - 1 && event.deltaY > 0) return
      event.preventDefault()
      row.scrollLeft = Math.max(0, Math.min(max, row.scrollLeft + event.deltaY))
    }
    row.addEventListener("wheel", wheel, { passive: false })
    return () => row.removeEventListener("wheel", wheel)
  }, [])

  return (
    <div
      ref={rowRef}
      className="-mx-1 no-scrollbar flex gap-2.5 overflow-x-auto px-1 py-1"
      data-testid="images"
    >
      {photos.map((photo) => (
        <button
          key={photo.id}
          type="button"
          {...photoDragHandlers(
            { id: photo.id, thumb: thumbUrl(photo.id) },
            (target) => onFile(photo, target)
          )}
          onClick={(event) => onSelect(photo, originOf(event.currentTarget))}
          title={`${photo.name}\nHold to drag into a folder`}
          className={cn(
            "group/image relative size-32 shrink-0 touch-pan-x overflow-hidden rounded-xl border border-input outline-none select-none [-webkit-touch-callout:none] focus-visible:ring-2 focus-visible:ring-ring",
            held === photo.id && "opacity-40"
          )}
        >
          <img
            src={thumbUrl(photo.id)}
            alt={photo.name}
            loading="lazy"
            draggable={false}
            className="size-full object-cover transition-transform duration-300 group-hover/image:scale-105 motion-reduce:transition-none"
          />
        </button>
      ))}
    </div>
  )
}
