import * as React from "react"
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  MoreHorizontalIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  FOLDER_COLORS,
  thumbUrl,
  type Folder,
  type FolderColor,
} from "@/lib/library"
import { cn } from "@/lib/utils"

type FolderRowProps = {
  folders: Folder[]
  onOpen: (folder: Folder) => void
  onRename: (folder: Folder) => void
  onDelete: (folder: Folder) => void
  /** The folders' new order after a drag, every id once. */
  onReorder: (ids: number[]) => void
}

/** How long a press must be held before it picks a folder up. */
const HOLD_MS = 220
/** How far a press may wander before it counts as a scroll, not a hold. */
const SLOP_PX = 6
/** Near the row's ends a dragged folder scrolls the row. */
const EDGE_PX = 56

type Drag = {
  id: number
  from: number
  to: number
  /** How far the folder has moved from its slot, in pixels. */
  dx: number
  /** Distance between one folder's slot and the next. */
  step: number
}

/**
 * The folders as one row of icons that scrolls sideways. A mouse wheel
 * scrolls it too, and arrows appear at whichever end has more to show.
 * Press and hold a folder to pick it up, then drag it to a new place: that
 * is the only way folders are ordered. Folders never go inside each other.
 */
export function FolderRow({
  folders,
  onOpen,
  onRename,
  onDelete,
  onReorder,
}: FolderRowProps) {
  const rowRef = React.useRef<HTMLDivElement>(null)
  const tiles = React.useRef(new Map<number, HTMLDivElement>())
  const [more, setMore] = React.useState({ left: false, right: false })
  const [drag, setDrag] = React.useState<Drag | null>(null)
  /** The press in progress: where it started and the hold timer. */
  const press = React.useRef<{
    id: number
    pointerId: number
    target: HTMLElement
    x: number
    y: number
    scroll: number
    lastX: number
    timer: number
    dragging: boolean
  } | null>(null)
  const frame = React.useRef(0)
  /** Set when a drag ends, so the click that follows does not open the folder. */
  const justDragged = React.useRef(false)

  const measure = React.useCallback(() => {
    const row = rowRef.current
    if (!row) return
    setMore({
      left: row.scrollLeft > 1,
      right: row.scrollLeft + row.clientWidth < row.scrollWidth - 1,
    })
  }, [])

  React.useEffect(() => {
    const row = rowRef.current
    if (!row) return
    measure()
    // An up/down wheel scrolls the row sideways while it has room to move.
    const wheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
      const max = row.scrollWidth - row.clientWidth
      if (max <= 0) return
      if (row.scrollLeft <= 0 && event.deltaY < 0) return
      if (row.scrollLeft >= max - 1 && event.deltaY > 0) return
      event.preventDefault()
      row.scrollLeft = Math.max(0, Math.min(max, row.scrollLeft + event.deltaY))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    row.addEventListener("wheel", wheel, { passive: false })
    return () => {
      observer.disconnect()
      row.removeEventListener("wheel", wheel)
    }
  }, [measure, folders.length])

  const page = (direction: 1 | -1) =>
    rowRef.current?.scrollBy({
      left: direction * rowRef.current.clientWidth * 0.8,
      behavior: "smooth",
    })

  /** Distance between one folder's slot and the next. */
  const stride = () => {
    const [first, second] = folders.map((f) => tiles.current.get(f.id))
    if (first && second) return second.offsetLeft - first.offsetLeft
    return (first?.offsetWidth ?? 128) + 8
  }

  /** Work out where the held folder is and where it would land. */
  const follow = React.useCallback(() => {
    const row = rowRef.current
    const current = press.current
    if (!row || !current?.dragging) return
    const step = stride()
    const firstLeft = tiles.current.get(folders[0].id)?.offsetLeft ?? 0
    const pointer =
      current.lastX - row.getBoundingClientRect().left + row.scrollLeft
    const from = folders.findIndex((folder) => folder.id === current.id)
    const to = Math.max(
      0,
      Math.min(folders.length - 1, Math.floor((pointer - firstLeft) / step))
    )
    const dx = current.lastX - current.x + (row.scrollLeft - current.scroll)
    setDrag({ id: current.id, from, to, dx, step })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stride reads refs
  }, [folders])

  // While a folder is held near either end, keep scrolling the row.
  const autoScroll = React.useCallback(() => {
    const row = rowRef.current
    const current = press.current
    if (!row || !current?.dragging) return
    const rect = row.getBoundingClientRect()
    let speed = 0
    if (current.lastX < rect.left + EDGE_PX)
      speed = -Math.ceil((rect.left + EDGE_PX - current.lastX) / 6)
    else if (current.lastX > rect.right - EDGE_PX)
      speed = Math.ceil((current.lastX - (rect.right - EDGE_PX)) / 6)
    if (speed !== 0) {
      row.scrollLeft += speed
      follow()
    }
  }, [follow])

  const end = (commit: boolean) => {
    const current = press.current
    press.current = null
    if (!current) return
    window.clearTimeout(current.timer)
    cancelAnimationFrame(frame.current)
    if (!current.dragging) return
    if (current.target.hasPointerCapture(current.pointerId))
      current.target.releasePointerCapture(current.pointerId)
    justDragged.current = true
    window.setTimeout(() => (justDragged.current = false), 0)
    if (commit && drag && drag.to !== drag.from) {
      const ids = folders.map((folder) => folder.id)
      ids.splice(drag.from, 1)
      ids.splice(drag.to, 0, drag.id)
      onReorder(ids)
    }
    setDrag(null)
  }

  // Escape puts a held folder back where it was.
  React.useEffect(() => {
    if (!drag) return
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") end(false)
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  })

  const handlers = (folder: Folder) => ({
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || folders.length < 2) return
      const target = event.currentTarget
      const row = rowRef.current
      press.current = {
        id: folder.id,
        pointerId: event.pointerId,
        target,
        x: event.clientX,
        y: event.clientY,
        scroll: row?.scrollLeft ?? 0,
        lastX: event.clientX,
        dragging: false,
        timer: window.setTimeout(() => {
          const current = press.current
          if (!current || current.id !== folder.id) return
          current.dragging = true
          current.scroll = rowRef.current?.scrollLeft ?? 0
          try {
            target.setPointerCapture(current.pointerId)
          } catch {
            // The pointer is already gone; the next move or release ends it.
          }
          follow()
          const loop = () => {
            if (!press.current?.dragging) return
            autoScroll()
            frame.current = requestAnimationFrame(loop)
          }
          frame.current = requestAnimationFrame(loop)
        }, HOLD_MS),
      }
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      const current = press.current
      if (!current || current.pointerId !== event.pointerId) return
      current.lastX = event.clientX
      if (current.dragging) {
        event.preventDefault()
        follow()
      } else if (
        Math.hypot(event.clientX - current.x, event.clientY - current.y) >
        SLOP_PX
      ) {
        // Moved before the hold finished: a scroll or a click, not a drag.
        end(false)
      }
    },
    onPointerUp: () => end(true),
    onPointerCancel: () => end(false),
    onClickCapture: (event: React.MouseEvent) => {
      if (justDragged.current) {
        event.preventDefault()
        event.stopPropagation()
      }
    },
    onContextMenu: (event: React.MouseEvent) => {
      // A long press on a phone would open the callout instead of dragging.
      if (press.current) event.preventDefault()
    },
  })

  /** How far a folder that is not held slides to make room. */
  const shift = (index: number) => {
    if (!drag || index === drag.from) return 0
    if (drag.from < drag.to && index > drag.from && index <= drag.to)
      return -drag.step
    if (drag.to < drag.from && index >= drag.to && index < drag.from)
      return drag.step
    return 0
  }

  return (
    <div className="relative">
      <div
        ref={rowRef}
        onScroll={measure}
        className={cn(
          "-mx-2 no-scrollbar flex gap-2 overflow-x-auto px-2 pt-3 pb-1",
          drag && "cursor-grabbing select-none"
        )}
        data-testid="folders"
      >
        {folders.map((folder, index) => {
          const held = drag?.id === folder.id
          return (
            <div
              key={folder.id}
              ref={(node) => {
                if (node) tiles.current.set(folder.id, node)
                else tiles.current.delete(folder.id)
              }}
              data-folder-id={folder.id}
              className={cn(
                "shrink-0",
                held
                  ? "relative z-10"
                  : "transition-transform duration-200 ease-out motion-reduce:transition-none"
              )}
              style={{
                transform: held
                  ? `translateX(${drag.dx}px)`
                  : shift(index)
                    ? `translateX(${shift(index)}px)`
                    : undefined,
              }}
            >
              <FolderTile
                folder={folder}
                held={held}
                dragging={drag !== null}
                pressHandlers={handlers(folder)}
                onOpen={() => onOpen(folder)}
                onRename={() => onRename(folder)}
                onDelete={() => onDelete(folder)}
              />
            </div>
          )
        })}
      </div>
      {(["left", "right"] as const).map((side) => (
        <div
          key={side}
          className={cn(
            "pointer-events-none absolute inset-y-0 flex w-14 items-center from-card to-transparent transition-opacity",
            side === "left"
              ? "-left-2 justify-start bg-gradient-to-r"
              : "-right-2 justify-end bg-gradient-to-l",
            more[side] && !drag ? "opacity-100" : "opacity-0"
          )}
        >
          <Button
            variant="secondary"
            size="icon"
            className={cn(
              "size-7 rounded-full",
              more[side] && !drag && "pointer-events-auto"
            )}
            tabIndex={more[side] ? 0 : -1}
            aria-label={side === "left" ? "Scroll left" : "Scroll right"}
            onClick={() => page(side === "left" ? -1 : 1)}
          >
            {side === "left" ? <ChevronLeftIcon /> : <ChevronRightIcon />}
          </Button>
        </div>
      ))}
    </div>
  )
}

function FolderTile({
  folder,
  held,
  dragging,
  pressHandlers,
  onOpen,
  onRename,
  onDelete,
}: {
  folder: Folder
  /** True while this folder is picked up. */
  held: boolean
  /** True while any folder is picked up: hover effects pause. */
  dragging: boolean
  pressHandlers: React.HTMLAttributes<HTMLElement>
  onOpen: () => void
  onRename: () => void
  onDelete: () => void
}) {
  return (
    <div
      className={cn(
        "relative w-32",
        // Only the held folder stays open while dragging.
        dragging ? (held ? "group/tile is-open" : "") : "group/tile"
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        {...pressHandlers}
        className={cn(
          "flex w-full touch-pan-x flex-col items-center gap-2 rounded-xl px-2 pt-2 pb-1.5 outline-none select-none [-webkit-touch-callout:none] focus-visible:ring-2 focus-visible:ring-ring",
          held &&
            "scale-105 cursor-grabbing bg-muted/60 shadow-xl ring-1 ring-border transition-transform"
        )}
        title={`${folder.name} — click to open, hold to move`}
      >
        <FolderIcon
          cover={folder.cover}
          count={folder.count}
          color={folder.color}
        />
        <span className="w-full truncate text-center text-xs font-medium">
          {folder.name}
        </span>
        <span className="-mt-1.5 text-[11px] text-muted-foreground tabular-nums">
          {folder.count} {folder.count === 1 ? "photo" : "photos"}
        </span>
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="secondary"
            size="icon"
            className="absolute top-0 right-1 size-6 rounded-full opacity-0 group-hover/tile:opacity-100 group-[.is-open]/tile:opacity-0 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-80"
            aria-label={`More for ${folder.name}`}
          >
            <MoreHorizontalIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onRename}>
            <PencilIcon />
            Rename
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={onDelete}>
            <Trash2Icon />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

const EASE = "duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)]"

/**
 * A folder drawn in CSS. On hover (or keyboard focus) its front swings open
 * toward the viewer and the newest photo rises out of it; an empty folder
 * shows a blank sheet. Motion is skipped for people who ask for less.
 */
export function FolderIcon({
  cover,
  count,
  color,
  className,
}: {
  cover: number | null
  count: number
  color: FolderColor
  className?: string
}) {
  const sheets = Math.min(count, 2)
  const paint = FOLDER_COLORS[color] ?? FOLDER_COLORS.periwinkle
  return (
    <div
      className={cn("relative h-[76px] w-24 [perspective:520px]", className)}
      style={
        {
          "--folder-back": paint.back,
          "--folder-front-from": paint.front[0],
          "--folder-front-to": paint.front[1],
        } as React.CSSProperties
      }
      aria-hidden="true"
    >
      {/* Back panel with its tab. */}
      <div className="absolute top-0 left-0 h-3 w-10 rounded-t-md bg-[var(--folder-back)]" />
      <div className="absolute inset-x-0 top-2 bottom-0 rounded-lg rounded-tl-none bg-[var(--folder-back)] shadow-[inset_0_-12px_18px_rgba(0,0,0,0.25)]" />

      {/* Paper behind the cover, for folders holding more than one photo. */}
      {sheets > 1 && (
        <div
          className={cn(
            "absolute inset-x-3 top-3 bottom-3 rotate-[-4deg] rounded-sm bg-neutral-200 transition-transform motion-reduce:transition-none",
            EASE,
            "group-focus-within/tile:-translate-y-3 group-hover/tile:-translate-y-3 group-hover/tile:rotate-[-9deg] group-[.is-open]/tile:-translate-y-3"
          )}
        />
      )}

      {/* The newest photo, or a blank sheet. */}
      <div
        className={cn(
          "absolute inset-x-2.5 top-3 bottom-3 overflow-hidden rounded-sm bg-neutral-100 shadow-md transition-transform motion-reduce:transition-none",
          EASE,
          "group-focus-within/tile:-translate-y-5 group-hover/tile:-translate-y-5 group-hover/tile:rotate-[3deg] group-[.is-open]/tile:-translate-y-5"
        )}
      >
        {cover !== null && (
          <img
            src={thumbUrl(cover)}
            alt=""
            loading="lazy"
            draggable={false}
            className="size-full object-cover"
          />
        )}
      </div>

      {/* Front flap, hinged at the bottom, swings open toward the viewer. */}
      <div
        className={cn(
          "absolute inset-x-0 top-5 bottom-0 origin-bottom rounded-lg bg-gradient-to-b from-[var(--folder-front-from)] to-[var(--folder-front-to)] shadow-[0_-1px_0_rgba(255,255,255,0.35)_inset,0_6px_14px_-6px_rgba(0,0,0,0.6)] transition-transform motion-reduce:transition-none",
          EASE,
          "group-focus-within/tile:[transform:rotateX(-38deg)] group-hover/tile:[transform:rotateX(-38deg)] group-[.is-open]/tile:[transform:rotateX(-38deg)]"
        )}
      />
    </div>
  )
}
