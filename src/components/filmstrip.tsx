import { PlusIcon, XIcon } from "lucide-react"

import type { Item } from "@/lib/items"
import { cn } from "@/lib/utils"

type FilmstripProps = {
  items: Item[]
  selectedId: number
  onSelect: (id: number) => void
  onRemove: (id: number) => void
  /** Open the file chooser to add more photos. */
  onAdd: () => void
}

/** The row of thumbnails: pick a photo to edit, remove one, or add more. */
export function Filmstrip({
  items,
  selectedId,
  onSelect,
  onRemove,
  onAdd,
}: FilmstripProps) {
  return (
    <div className="px-3 pb-3">
      <div
        className="mx-auto no-scrollbar flex max-w-6xl gap-2 overflow-x-auto overscroll-none rounded-xl border border-input bg-input/30 p-2 backdrop-blur-[10px] backdrop-grayscale"
        data-testid="filmstrip"
      >
        {items.map((item) => (
          <div key={item.id} className="group relative shrink-0">
            <button
              type="button"
              onClick={() => onSelect(item.id)}
              aria-label={`Edit ${item.name}`}
              aria-current={item.id === selectedId}
              className={cn(
                "block size-12 cursor-pointer overflow-hidden rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring",
                item.id === selectedId
                  ? "ring-2 ring-primary"
                  : "opacity-60 ring-1 ring-border hover:opacity-100"
              )}
            >
              <img
                src={item.thumb}
                alt=""
                draggable={false}
                className="size-full object-cover"
              />
            </button>
            <button
              type="button"
              onClick={() => onRemove(item.id)}
              aria-label={`Remove ${item.name}`}
              className={cn(
                "absolute -top-1.5 -right-1.5 flex size-5 cursor-pointer items-center justify-center rounded-full bg-secondary text-secondary-foreground shadow ring-1 ring-border transition-opacity outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring",
                item.id === selectedId
                  ? "opacity-100"
                  : "opacity-0 group-hover:opacity-100"
              )}
            >
              <XIcon className="size-3" />
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={onAdd}
          aria-label="Add photos"
          className="flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-md border border-dashed border-input text-muted-foreground outline-none hover:border-muted-foreground/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <PlusIcon className="size-5" />
        </button>
      </div>
    </div>
  )
}
