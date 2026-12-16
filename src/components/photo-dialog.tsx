import * as React from "react"
import {
  XIcon,
  DownloadIcon,
  FolderInputIcon,
  ImagesIcon,
  Share2Icon,
  Trash2Icon,
} from "lucide-react"
import { toast } from "sonner"

import { InlineName } from "@/components/inline-name"
import { PhotoShareDialog } from "@/components/photo-share-dialog"
import type { Prompt } from "@/components/prompt-dialog"
import {
  ActionBar,
  ActionButton,
  ActionDivider,
  ActionSpacer,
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
export type Origin = {
  rect: DOMRect
  aspect: number
  /** The thumbnail itself, to find where it is when the photo closes. */
  element?: Element
}

/** The origin of a thumbnail element (or one holding the thumbnail's img). */
export function originOf(element: Element): Origin {
  const img =
    element instanceof HTMLImageElement ? element : element.querySelector("img")
  const aspect =
    img && img.naturalWidth > 0 ? img.naturalWidth / img.naturalHeight : 1
  return { rect: element.getBoundingClientRect(), aspect, element }
}

/**
 * The photo box's look while it sits on a thumbnail at `thumb`, given where
 * the box rests (`end`): moved and scaled onto it, cropped square like it.
 */
function onThumbnail(end: DOMRect, thumb: DOMRect): Keyframe {
  const scale = Math.max(thumb.width / end.width, thumb.height / end.height)
  const dx = thumb.left + thumb.width / 2 - (end.left + end.width / 2)
  const dy = thumb.top + thumb.height / 2 - (end.top + end.height / 2)
  const insetX = Math.max(0, (end.width * scale - thumb.width) / 2 / scale)
  const insetY = Math.max(0, (end.height * scale - thumb.height) / 2 / scale)
  return {
    transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
    clipPath: `inset(${insetY}px ${insetX}px round ${12 / scale}px)`,
  }
}

const AT_REST: Keyframe = {
  transform: "none",
  clipPath: "inset(0px 0px round 0px)",
}
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)"
const reducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches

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
  canShare,
}: {
  photo: Photo | null
  /** The thumbnail it was opened from: the photo grows out of it. */
  from: Origin | null
  folders: Folder[]
  onClose: () => void
  /** Reload the library after a change. */
  onChanged: () => void
  onPrompt: (prompt: Prompt) => void
  /** True when the photo is yours, so you can share it by link. */
  canShare: boolean
}) {
  const [sharing, setSharing] = React.useState(false)
  const folder = folders.find((each) => each.id === photo?.folderId) ?? null
  const size = from ? photoSize(from.aspect) : null
  const [loaded, setLoaded] = React.useState<number | null>(null)

  // Grow the photo out of its thumbnail: start on top of the thumbnail,
  // cropped square like it, and open out to its place in the dialog.
  // (Done as the box appears: the dialog mounts its content a render after
  // it opens.)
  const photoId = photo?.id ?? null
  const origin = from?.rect ?? null
  const photoBox = React.useRef<HTMLDivElement | null>(null)
  const contentRef = React.useRef<HTMLDivElement>(null)
  const closing = React.useRef(false)

  // Close the way it opened: the photo shrinks back into its thumbnail
  // (wherever that is now) while the rest of the panel fades away.
  const close = async () => {
    const box = photoBox.current
    const content = contentRef.current
    const thumb = from?.element
    if (closing.current) return
    if (
      !box ||
      !content ||
      !thumb?.isConnected ||
      reducedMotion() ||
      thumb.getBoundingClientRect().width === 0
    ) {
      onClose()
      return
    }
    closing.current = true
    for (const running of box.getAnimations()) running.cancel()
    const end = box.getBoundingClientRect()
    const target = thumb.getBoundingClientRect()
    const timing = { duration: 320, easing: EASE, fill: "forwards" as const }
    const fade = {
      duration: 200,
      easing: "ease-out",
      fill: "forwards" as const,
    }
    const running = [
      box.animate([AT_REST, onThumbnail(end, target)], timing),
      // The panel around the photo: its other parts, its fill and edge.
      ...[...content.children]
        .filter((child) => !child.contains(box))
        .map((child) => child.animate([{ opacity: 1 }, { opacity: 0 }], fade)),
      content.animate(
        [{}, { backgroundColor: "transparent", boxShadow: "none" }],
        fade
      ),
      ...[...document.querySelectorAll('[data-slot="dialog-overlay"]')].map(
        (overlay) => overlay.animate([{ opacity: 1 }, { opacity: 0 }], timing)
      ),
    ]
    await Promise.allSettled(running.map((each) => each.finished))
    closing.current = false
    onClose()
  }

  const boxRef = React.useCallback(
    (box: HTMLDivElement | null) => {
      photoBox.current = box
      if (!box || photoId === null || !origin) return
      if (reducedMotion()) return
      // Measure where it rests, not where a running opening has it.
      for (const running of box.getAnimations()) running.cancel()
      const end = box.getBoundingClientRect()
      if (end.width === 0 || end.height === 0) return
      box.animate([onThumbnail(end, origin), AT_REST], {
        duration: 380,
        easing: EASE,
      })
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
      title: "Delete this picture?",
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
    <Dialog
      open={photo !== null}
      onOpenChange={(open) => !open && void close()}
    >
      <DialogContent
        ref={contentRef}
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
              {canShare && (
                <ActionButton
                  icon={<Share2Icon />}
                  label="Share"
                  title="Share this picture by link"
                  onClick={() => setSharing(true)}
                  data-testid="share-photo"
                />
              )}
              <ActionButton
                icon={<Trash2Icon />}
                label="Delete"
                tone="danger"
                onClick={remove}
              />
              <ActionDivider />
              {/* Only the button downloads: the size beside it is a label. */}
              <div className="flex shrink-0 items-center">
                <ActionButton
                  primary
                  icon={<DownloadIcon />}
                  label="Download"
                  title={`Download, ${formatBytes(photo.bytes)}`}
                  onClick={() => void save()}
                  className="@md:rounded-r-none"
                />
                <span className="hidden h-8 shrink-0 cursor-default items-center rounded-r-lg border-l border-primary-foreground/25 bg-primary px-2 text-xs text-primary-foreground/70 tabular-nums select-none @md:flex">
                  {formatBytes(photo.bytes)}
                </span>
              </div>
            </ActionBar>
          </>
        )}
      </DialogContent>
      {photo && canShare && (
        <PhotoShareDialog
          photo={photo}
          open={sharing}
          onOpenChange={setSharing}
        />
      )}
    </Dialog>
  )
}
