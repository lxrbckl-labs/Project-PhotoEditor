import * as React from "react"

/**
 * Press and hold a saved photo to pick it up, then drop it on a folder to
 * file it there, or on the Images panel to take it out of its folder.
 *
 * One drag at a time, shared through a tiny store, so the folder under the
 * pointer can open up and the Images panel can light up while a photo is
 * held over them. Drop targets are marked in the page: a folder tile with
 * `data-folder-id`, the Images panel with `data-photo-drop="images"`.
 */

/** How long a press must be held before it picks a photo up. */
const HOLD_MS = 220
/** How far a press may wander before it counts as a scroll, not a hold. */
const SLOP_PX = 6

/** Where a held photo would land: a folder, Images, or nowhere. */
export type DropTarget = number | "images" | null

export type PhotoDragState = {
  photoId: number
  /** Its thumbnail, drawn under the pointer. */
  thumb: string
  x: number
  y: number
  over: DropTarget
} | null

let state: PhotoDragState = null
const listeners = new Set<() => void>()
const set = (next: PhotoDragState) => {
  state = next
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The photo being dragged right now, if any. */
export function usePhotoDrag(): PhotoDragState {
  return React.useSyncExternalStore(
    subscribe,
    () => state,
    () => null
  )
}

/** What lies under a point: a folder tile, the Images panel, or neither. */
function targetAt(x: number, y: number): DropTarget {
  const element = document.elementFromPoint(x, y)
  const folder = element?.closest<HTMLElement>("[data-folder-id]")
  if (folder) return Number(folder.dataset.folderId)
  if (element?.closest('[data-photo-drop="images"]')) return "images"
  return null
}

/** The press in progress. Module-wide: one at a time, and it must outlive
 * the re-renders a drag causes. */
type Press = {
  photo: { id: number; thumb: string }
  onDrop: (target: Exclude<DropTarget, null>) => void
  pointerId: number
  target: HTMLElement
  x: number
  y: number
  timer: number
  dragging: boolean
}
let press: Press | null = null
/** Set when a drag ends, so the click that follows does not open the photo. */
let justDragged = false

function end(commit: boolean) {
  const current = press
  press = null
  if (!current) return
  window.clearTimeout(current.timer)
  window.removeEventListener("keydown", escape)
  window.removeEventListener("touchmove", holdStill)
  if (!current.dragging) return
  if (current.target.hasPointerCapture(current.pointerId))
    current.target.releasePointerCapture(current.pointerId)
  const over = state?.over ?? null
  set(null)
  justDragged = true
  window.setTimeout(() => (justDragged = false), 0)
  if (commit && over !== null) current.onDrop(over)
}

function escape(event: KeyboardEvent) {
  if (event.key === "Escape") end(false)
}

/**
 * While a photo is held, a finger moving it must not scroll the page or its
 * row instead: on a phone the browser would take the gesture over and
 * cancel the drag. Stopping the touch's default keeps it a drag.
 */
function holdStill(event: TouchEvent) {
  if (press?.dragging) event.preventDefault()
}

/**
 * Pointer handlers for one photo tile. `onDrop` gets where it was let go;
 * a press that is not held long enough stays an ordinary click.
 */
export function photoDragHandlers(
  photo: { id: number; thumb: string },
  onDrop: (target: Exclude<DropTarget, null>) => void
) {
  return {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return
      end(false)
      const target = event.currentTarget
      const { pointerId, clientX, clientY } = event
      // Listening from the press on: a listener added mid-gesture may come
      // too late to stop the scroll that has already begun.
      window.addEventListener("touchmove", holdStill, { passive: false })
      press = {
        photo,
        onDrop,
        pointerId,
        target,
        x: clientX,
        y: clientY,
        dragging: false,
        timer: window.setTimeout(() => {
          if (!press || press.pointerId !== pointerId) return
          press.dragging = true
          try {
            target.setPointerCapture(pointerId)
          } catch {
            // The pointer is already gone; the release ends it.
          }
          window.addEventListener("keydown", escape)
          set({
            photoId: photo.id,
            thumb: photo.thumb,
            x: press.x,
            y: press.y,
            over: targetAt(press.x, press.y),
          })
        }, HOLD_MS),
      }
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      if (!press || press.pointerId !== event.pointerId) return
      if (press.dragging) {
        event.preventDefault()
        set({
          photoId: press.photo.id,
          thumb: press.photo.thumb,
          x: event.clientX,
          y: event.clientY,
          over: targetAt(event.clientX, event.clientY),
        })
      } else if (
        Math.hypot(event.clientX - press.x, event.clientY - press.y) > SLOP_PX
      ) {
        // Moved before the hold finished: a scroll or a click, not a drag.
        end(false)
      }
    },
    onPointerUp: () => end(true),
    onPointerCancel: () => end(false),
    onClickCapture: (event: React.MouseEvent) => {
      // The click that ends a drag does not also open the photo.
      if (justDragged) {
        event.preventDefault()
        event.stopPropagation()
      }
    },
    onContextMenu: (event: React.MouseEvent) => {
      // A long press on a phone would open the callout instead of dragging.
      if (press) event.preventDefault()
    },
    onDragStart: (event: React.DragEvent) => event.preventDefault(),
  }
}
