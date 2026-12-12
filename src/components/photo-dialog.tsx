import * as React from "react"
import {
  XIcon,
  DownloadIcon,
  FolderInputIcon,
  ImagesIcon,
  Trash2Icon,
} from "lucide-react"
import { toast } from "sonner"

import { InlineName } from "@/components/inline-name"
import type { Prompt } from "@/components/prompt-dialog"
import {
  ActionBar,
  ActionButton,
  ActionDivider,
  ActionSpacer,
  ActionText,
} from "@/components/ui/action-bar"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { formatBytes } from "@/lib/format"
import { download } from "@/lib/image"
import {
  deletePhoto,
  fetchPhoto,
  fileUrl,
  FOLDER_COLORS,
  thumbUrl,
  updatePhoto,
  type Folder,
  type Photo,
} from "@/lib/library"
import { cn } from "@/lib/utils"

/** Where a photo was opened from: its thumbnail's box and the picture's shape. */
export type Origin = { rect: DOMRect; aspect: number }

/** The origin of a thumbnail element (or one holding the thumbnail's img). */
export function originOf(element: Element): Origin {
  const img =
    element instanceof HTMLImageElement ? element : element.querySelector("img")
  const aspect =
    img && img.naturalWidth > 0 ? img.naturalWidth / img.naturalHeight : 1
  return { rect: element.getBoundingClientRect(), aspect }
}

/** Gap kept around the dialog, and its padding (Tailwind's 2rem and p-3). */
const EDGE = 32
const PADDING = 12
const MAX_WIDTH = 672 // sm:max-w-2xl

/** The photo's size in the dialog: as large as fits, its shape kept. */
function photoSize(aspect: number) {
  const width = Math.min(MAX_WIDTH, window.innerWidth - EDGE) - PADDING * 2
  const height = window.innerHeight * 0.65
  const w = Math.min(width, height * aspect)
  return { w: Math.round(w), h: Math.round(w / aspect) }
}

const fail = (error: unknown) =>
  toast.error(error instanceof Error ? error.message : String(error))

/**
 * One saved photo, large, with everything that can be done to it in one
 * action bar: file it in a folder (or take it out), download, rename,
 * delete. Saved photos are already edited, so they do not go back into the
 * editor.
 */
export function PhotoDialog({
  photo,
  from,
  folders,
  onClose,
  onChanged,
  onPrompt,
}: {
  photo: Photo | null
  /** The thumbnail it was opened from: the photo grows out of it. */
  from: Origin | null
  folders: Folder[]
  onClose: () => void
  /** Reload the library after a change. */
  onChanged: () => void
  onPrompt: (prompt: Prompt) => void
}) {
  const folder = folders.find((each) => each.id === photo?.folderId) ?? null
  const size = from ? photoSize(from.aspect) : null
  const [loaded, setLoaded] = React.useState<number | null>(null)

  // Grow the photo out of its thumbnail: start on top of the thumbnail,
  // cropped square like it, and open out to its place in the dialog.
  // (Done as the box appears: the dialog mounts its content a render after
  // it opens.)
  const photoId = photo?.id ?? null
  const origin = from?.rect ?? null
  const boxRef = React.useCallback(
    (box: HTMLDivElement | null) => {
      if (!box || photoId === null || !origin) return
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
      // Measure where it rests, not where a running opening has it.
      for (const running of box.getAnimations()) running.cancel()
      const end = box.getBoundingClientRect()
      if (end.width === 0 || end.height === 0) return
      const scale = Math.max(
        origin.width / end.width,
        origin.height / end.height
      )
      const dx = origin.left + origin.width / 2 - (end.left + end.width / 2)
      const dy = origin.top + origin.height / 2 - (end.top + end.height / 2)
      const insetX = Math.max(0, (end.width * scale - origin.width) / 2 / scale)
      const insetY = Math.max(
        0,
        (end.height * scale - origin.height) / 2 / scale
      )
      const radius = 12 / scale
      box.animate(
        [
          {
            transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
            clipPath: `inset(${insetY}px ${insetX}px round ${radius}px)`,
          },
          { transform: "none", clipPath: "inset(0px 0px round 0px)" },
        ],
        { duration: 380, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" }
      )
    },
    [photoId, origin]
  )

  const move = async (target: Folder | null) => {
    if (!photo) return
    try {
      await updatePhoto(photo.id, { folderId: target?.id ?? null })
      toast.success(target ? `Moved to ${target.name}` : "Moved to Images")
      onChanged()
    } catch (error) {
      fail(error)
    }
  }

  const save = async () => {
    if (!photo) return
    try {
      await download(await fetchPhoto(photo), photo.name)
    } catch (error) {
      fail(error)
    }
  }

  const rename = async (name: string) => {
    if (!photo) return
    try {
      await updatePhoto(photo.id, { name })
      onChanged()
    } catch (error) {
      fail(error)
    }
  }

  const remove = () =>
    photo &&
    onPrompt({
      title: `Delete “${photo.name}”?`,
      description:
        "This cannot be undone. Once it is gone, the picture can be edited and saved again.",
      confirm: "Delete",
      danger: true,
      onConfirm: async () => {
        try {
          await deletePhoto(photo.id)
          onClose()
          onChanged()
        } catch (error) {
          fail(error)
        }
      },
    })

  return (
    <Dialog open={photo !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="gap-3 p-3 sm:max-w-2xl"
        // The photo itself does the opening; the panel only fades in.
        style={
          from ? ({ "--tw-enter-scale": 1 } as React.CSSProperties) : undefined
        }
        showCloseButton={false}
        // Open without lighting up a control (the name showed a focus ring).
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogTitle className="sr-only">{photo?.name}</DialogTitle>
        <DialogDescription className="sr-only">
          A saved photo and what can be done with it.
        </DialogDescription>
        {/* Close, top left on its own row above the photo, clear of it. */}
        <div className="flex justify-start">
          <DialogClose asChild>
            <Button
              variant="outline"
              size="icon"
              className="size-10.5 rounded-xl"
              aria-label="Close"
              title="Close"
            >
              <XIcon />
            </Button>
          </DialogClose>
        </div>
        {photo && (
          <>
            {size ? (
              // Sized up front from the thumbnail's shape, so it can open
              // out of it at once: the thumbnail shows until the full photo
              // has loaded over it.
              <div className="flex justify-center">
                <div
                  ref={boxRef}
                  className="relative z-10 overflow-hidden bg-black/40"
                  style={{ width: size.w, height: size.h }}
                >
                  <img
                    src={thumbUrl(photo.id)}
                    alt=""
                    className="absolute inset-0 size-full object-cover"
                  />
                  <img
                    src={fileUrl(photo.id)}
                    alt={photo.name}
                    onLoad={() => setLoaded(photo.id)}
                    className={cn(
                      "absolute inset-0 size-full object-contain transition-opacity duration-200",
                      loaded === photo.id ? "opacity-100" : "opacity-0"
                    )}
                  />
                </div>
              </div>
            ) : (
              <div className="flex max-h-[65svh] items-center justify-center overflow-hidden bg-black/40">
                <img
                  src={fileUrl(photo.id)}
                  alt={photo.name}
                  className="max-h-[65svh] w-auto max-w-full object-contain"
                />
              </div>
            )}
            <ActionBar label={`Actions for ${photo.name}`}>
              {/* The name, tap to rename, sized like a button in the bar. */}
              <div className="min-w-0 shrink">
                <InlineName
                  value={photo.name}
                  label="Photo name"
                  onSave={rename}
                  // Long names are cut short (…) so the bar never runs over.
                  className="h-8 max-w-[min(16rem,40vw)] px-2 py-0 text-[13px] leading-8 font-medium"
                />
              </div>
              <ActionText className="px-0">
                in {folder ? folder.name : "Images"}
              </ActionText>
              <ActionSpacer />
              <ActionDivider />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <ActionButton
                    icon={<FolderInputIcon />}
                    label="Move to folder"
                    title={`In ${folder ? folder.name : "Images"}. Move to…`}
                  />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-52">
                  <DropdownMenuLabel>Move to</DropdownMenuLabel>
                  {folders.map((each) => (
                    <DropdownMenuItem
                      key={each.id}
                      disabled={each.id === folder?.id}
                      onSelect={() => void move(each)}
                    >
                      <span
                        className="size-2.5 shrink-0 rounded-full"
                        style={{
                          background: FOLDER_COLORS[each.color].front[1],
                        }}
                      />
                      <span className="truncate">{each.name}</span>
                    </DropdownMenuItem>
                  ))}
                  {/* Out of every folder: its own section, like New Folder. */}
                  {folders.length > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuItem
                    disabled={folder === null}
                    onSelect={() => void move(null)}
                  >
                    <ImagesIcon />
                    Images
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <ActionButton
                icon={<Trash2Icon />}
                label="Delete"
                tone="danger"
                onClick={remove}
              />
              <ActionDivider />
              <ActionButton
                primary
                icon={<DownloadIcon />}
                label="Download"
                title={`Download, ${formatBytes(photo.bytes)}`}
                onClick={() => void save()}
              >
                <span className="hidden items-center self-stretch border-l border-primary-foreground/25 pl-2 text-xs font-normal tabular-nums opacity-70 @md:flex">
                  {formatBytes(photo.bytes)}
                </span>
              </ActionButton>
            </ActionBar>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
