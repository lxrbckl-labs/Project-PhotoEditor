import {
  DownloadIcon,
  FolderInputIcon,
  ImagesIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react"
import { toast } from "sonner"

import type { Prompt } from "@/components/prompt-dialog"
import {
  ActionBar,
  ActionButton,
  ActionDivider,
  ActionSpacer,
} from "@/components/ui/action-bar"
import {
  Dialog,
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

  const rename = () =>
    photo &&
    onPrompt({
      title: "Rename photo",
      initial: photo.name,
      confirm: "Rename",
      onConfirm: async (name) => {
        try {
          await updatePhoto(photo.id, { name })
          onChanged()
        } catch (error) {
          fail(error)
        }
      },
    })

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
      <DialogContent className="gap-3 p-3 sm:max-w-2xl">
        <DialogTitle className="sr-only">{photo?.name}</DialogTitle>
        <DialogDescription className="sr-only">
          A saved photo and what can be done with it.
        </DialogDescription>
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
              <div className="flex min-w-0 shrink flex-col px-1.5 leading-tight">
                <span className="truncate text-sm font-medium">
                  {photo.name}
                </span>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {formatBytes(photo.bytes)} · {folder ? folder.name : "Images"}
                </span>
              </div>
              <ActionSpacer />
              <ActionDivider />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <ActionButton
                    icon={<FolderInputIcon />}
                    label="Move to folder"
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
                icon={<DownloadIcon />}
                label="Download"
                onClick={() => void save()}
              />
              <ActionButton
                icon={<PencilIcon />}
                label="Rename"
                onClick={rename}
              />
              <ActionButton
                icon={<Trash2Icon />}
                label="Delete"
                tone="danger"
                onClick={remove}
              />
            </ActionBar>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
