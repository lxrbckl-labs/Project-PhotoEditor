import { ImagePlusIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

type DropzoneProps = {
  /** True while files are being dragged over the window. */
  active: boolean
  busy: boolean
  /** Open the file chooser. */
  onPick: () => void
}

/** The empty state: one big target for dropping or choosing photos. */
export function Dropzone({ active, busy, onPick }: DropzoneProps) {
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <button
        type="button"
        onClick={onPick}
        className={cn(
          "flex w-full max-w-xl cursor-pointer flex-col items-center gap-4 rounded-2xl border border-dashed px-8 py-16 text-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
          active
            ? "border-primary bg-primary/5"
            : "border-border hover:border-muted-foreground/60 hover:bg-muted/40"
        )}
      >
        <div className="flex size-12 items-center justify-center rounded-full bg-muted">
          <ImagePlusIcon className="size-5 text-muted-foreground" />
        </div>
        <div className="space-y-1">
          <p className="text-base font-medium">
            {busy ? "Opening photos…" : "Drop photos here"}
          </p>
          <p className="text-sm text-muted-foreground">
            One or many. Or paste, or choose files. Nothing leaves this device.
          </p>
        </div>
        <Button asChild variant="secondary" size="sm">
          <span>Choose photos</span>
        </Button>
      </button>
    </div>
  )
}
