import * as React from "react"

import { POSITIONS, type Position } from "@/lib/auth"
import { cn } from "@/lib/utils"

/** The things that can be placed on screen. */
export type Piece = "toast" | "avatar"

const LABEL: Record<Position, string> = {
  "top-left": "top left",
  "top-center": "top middle",
  "top-right": "top right",
  "bottom-left": "bottom left",
  "bottom-center": "bottom middle",
  "bottom-right": "bottom right",
}

/** Where each spot sits inside its cell of the little screen. */
function alignment(position: Position) {
  const [vertical, horizontal] = position.split("-")
  return cn(
    vertical === "top" ? "items-start" : "items-end",
    horizontal === "left"
      ? "justify-start"
      : horizontal === "right"
        ? "justify-end"
        : "justify-center"
  )
}

/** The spot the arrow keys lead to from `from`, or null at an edge. */
function step(from: Position, key: string): Position | null {
  const index = POSITIONS.indexOf(from)
  const row = Math.floor(index / 3)
  const column = index % 3
  const next =
    key === "ArrowLeft" && column > 0
      ? index - 1
      : key === "ArrowRight" && column < 2
        ? index + 1
        : key === "ArrowUp" && row > 0
          ? index - 3
          : key === "ArrowDown" && row < 1
            ? index + 3
            : null
  return next === null ? null : POSITIONS[next]
}

type Drag = {
  piece: Piece
  pointerId: number
  x: number
  y: number
  dx: number
  dy: number
  /** The spot under the pointer, if any. */
  over: Position | null
}

/**
 * One little screen with the pieces on it: drag the notification bar or
 * your photo to a spot. A piece dropped on the other's spot, or off the
 * screen, slides back to where it was. With the keyboard, focus a piece
 * and use the arrow keys.
 */
export function LayoutPicker({
  places,
  render,
  onMove,
}: {
  places: Record<Piece, Position>
  /** What each piece looks like. */
  render: Record<Piece, React.ReactNode>
  onMove: (piece: Piece, position: Position) => void
}) {
  const cells = React.useRef(new Map<Position, HTMLDivElement>())
  const [drag, setDrag] = React.useState<Drag | null>(null)
  /** A piece sliding back to its spot after a refused drop. */
  const [returning, setReturning] = React.useState<Piece | null>(null)
  const names: Record<Piece, string> = {
    toast: "Notifications",
    avatar: "Profile photo",
  }

  const spotAt = (x: number, y: number): Position | null => {
    for (const [position, cell] of cells.current) {
      const box = cell.getBoundingClientRect()
      if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)
        return position
    }
    return null
  }

  const other = (piece: Piece): Piece =>
    piece === "toast" ? "avatar" : "toast"
  const allowed = (piece: Piece, position: Position | null) =>
    position !== null && position !== places[other(piece)]

  const finish = (commit: boolean) => {
    if (!drag) return
    const target = drag.over
    if (commit && allowed(drag.piece, target) && target !== places[drag.piece])
      onMove(drag.piece, target!)
    else if (drag.dx !== 0 || drag.dy !== 0) {
      // Refused or let go off the screen: slide back.
      setReturning(drag.piece)
      window.setTimeout(() => setReturning(null), 260)
    }
    setDrag(null)
  }

  return (
    <div
      className="relative grid aspect-[16/9] w-full touch-none grid-cols-3 grid-rows-2 gap-2 rounded-xl border border-input bg-input/20 p-2"
      role="group"
      aria-label="Where notifications and your photo appear"
    >
      {POSITIONS.map((position) => {
        const piece = (Object.keys(places) as Piece[]).find(
          (each) => places[each] === position
        )
        const target = drag?.over === position
        return (
          <div
            key={position}
            ref={(node) => {
              if (node) cells.current.set(position, node)
              else cells.current.delete(position)
            }}
            className={cn(
              "flex rounded-lg p-1.5 transition-colors",
              alignment(position),
              target &&
                (allowed(drag!.piece, position)
                  ? "bg-input/50 ring-1 ring-ring"
                  : "bg-destructive/10")
            )}
          >
            {piece && (
              <button
                type="button"
                aria-label={`${names[piece]}: ${LABEL[position]}. Drag, or use the arrow keys, to move.`}
                title={`${names[piece]} · drag to move`}
                className={cn(
                  "relative z-10 cursor-grab rounded-full outline-none select-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing",
                  drag?.piece === piece && "z-20 scale-110 drop-shadow-lg",
                  returning === piece &&
                    "transition-transform duration-250 ease-out"
                )}
                style={
                  drag?.piece === piece
                    ? {
                        transform: `translate(${drag.dx}px, ${drag.dy}px) scale(1.1)`,
                      }
                    : undefined
                }
                onPointerDown={(event) => {
                  if (event.button !== 0) return
                  event.currentTarget.setPointerCapture(event.pointerId)
                  setReturning(null)
                  setDrag({
                    piece,
                    pointerId: event.pointerId,
                    x: event.clientX,
                    y: event.clientY,
                    dx: 0,
                    dy: 0,
                    over: position,
                  })
                }}
                onPointerMove={(event) => {
                  if (!drag || drag.pointerId !== event.pointerId) return
                  setDrag({
                    ...drag,
                    dx: event.clientX - drag.x,
                    dy: event.clientY - drag.y,
                    over: spotAt(event.clientX, event.clientY),
                  })
                }}
                onPointerUp={() => finish(true)}
                onPointerCancel={() => finish(false)}
                onKeyDown={(event) => {
                  const next = step(position, event.key)
                  if (!event.key.startsWith("Arrow")) return
                  event.preventDefault()
                  // Skip over the other piece's spot, in the same direction.
                  const target =
                    next && next === places[other(piece)]
                      ? step(next, event.key)
                      : next
                  if (target && allowed(piece, target)) onMove(piece, target)
                }}
              >
                {render[piece]}
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}
