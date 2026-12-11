import * as React from "react"

import { PlusIcon } from "lucide-react"

import { thumbUrl, type Photo } from "@/lib/library"

/**
 * The Images queue: saved pictures that are in no folder, newest first, in
 * one row that scrolls sideways (a mouse wheel scrolls it too), ending in a
 * + tile that adds pictures edited here.
 */
export function ImagesRow({
  photos,
  onSelect,
  onAdd,
}: {
  photos: Photo[]
  onSelect: (photo: Photo) => void
  /** Choose pictures to add. */
  onAdd: () => void
}) {
  const rowRef = React.useRef<HTMLDivElement>(null)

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
          onClick={() => onSelect(photo)}
          title={photo.name}
          className="group/image relative size-24 shrink-0 overflow-hidden rounded-lg border border-input outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
      <button
        type="button"
        onClick={onAdd}
        aria-label="Add pictures to Images"
        title="Add pictures edited here"
        className="flex size-24 shrink-0 items-center justify-center rounded-lg border border-dashed border-input text-muted-foreground transition-colors outline-none hover:bg-input/30 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <PlusIcon className="size-6" />
      </button>
    </div>
  )
}
