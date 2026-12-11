import * as React from "react"

import { FOLDER_COLORS, thumbUrl, type Folder, type Photo } from "@/lib/library"

/**
 * The Images queue: every saved picture, newest first, in one row that
 * scrolls sideways (a mouse wheel scrolls it too). A picture filed in a
 * folder wears that folder's colour as a dot.
 */
export function ImagesRow({
  photos,
  folders,
  onSelect,
}: {
  photos: Photo[]
  folders: Folder[]
  onSelect: (photo: Photo) => void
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
      {photos.map((photo) => {
        const folder = folders.find((each) => each.id === photo.folderId)
        return (
          <button
            key={photo.id}
            type="button"
            onClick={() => onSelect(photo)}
            title={folder ? `${photo.name} · ${folder.name}` : photo.name}
            className="group/image relative size-24 shrink-0 overflow-hidden rounded-lg border border-input outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img
              src={thumbUrl(photo.id)}
              alt={photo.name}
              loading="lazy"
              draggable={false}
              className="size-full object-cover transition-transform duration-300 group-hover/image:scale-105 motion-reduce:transition-none"
            />
            {folder && (
              <span
                className="absolute right-1.5 bottom-1.5 size-2.5 rounded-full ring-2 ring-black/40"
                style={{ background: FOLDER_COLORS[folder.color].front[1] }}
              />
            )}
          </button>
        )
      })}
    </div>
  )
}
