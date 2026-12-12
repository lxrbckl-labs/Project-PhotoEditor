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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { formatBytes } from "@/lib/format"
import { download } from "@/lib/image"
import {
  deletePhoto,
  fetchPhoto,
  fileUrl,
  FOLDER_COLORS,
  updatePhoto,
  type Folder,
  type Photo,
} from "@/lib/library"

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
  folders,
  onClose,
  onChanged,
  onPrompt,
}: {
  photo: Photo | null
  folders: Folder[]
  onClose: () => void
  /** Reload the library after a change. */
  onChanged: () => void
  onPrompt: (prompt: Prompt) => void
}) {
  const folder = folders.find((each) => each.id === photo?.folderId) ?? null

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
        showCloseButton={false}
        // Open without lighting up a control (the name showed a focus ring).
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogTitle className="sr-only">{photo?.name}</DialogTitle>
        <DialogDescription className="sr-only">
          A saved photo and what can be done with it.
        </DialogDescription>
        {/* Close, on its own row above the photo so it never sits on it. */}
        <div className="flex justify-end">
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
            <div className="flex max-h-[65svh] items-center justify-center overflow-hidden rounded-lg bg-black/40">
              <img
                src={fileUrl(photo.id)}
                alt={photo.name}
                className="max-h-[65svh] w-auto max-w-full object-contain"
              />
            </div>
            <ActionBar label={`Actions for ${photo.name}`}>
              {/* The name, tap to rename, sized like a button in the bar. */}
              <div className="min-w-0 shrink">
                <InlineName
                  value={photo.name}
                  label="Photo name"
                  onSave={rename}
                  className="h-8 px-2 py-0 text-[13px] leading-8 font-medium"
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
                  <DropdownMenuItem
                    disabled={folder === null}
                    onSelect={() => void move(null)}
                  >
                    <ImagesIcon />
                    Images (no folder)
                  </DropdownMenuItem>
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
