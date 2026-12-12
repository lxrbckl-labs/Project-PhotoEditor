import * as React from "react"
import {
  ArrowLeftIcon,
  FolderPlusIcon,
  ImagePlusIcon,
  LogOutIcon,
  PlusIcon,
  UsersIcon,
  Trash2Icon,
} from "lucide-react"
import { toast } from "sonner"

import { AnimateSize } from "@/components/animate-size"
import { FolderIcon, FolderRow } from "@/components/folder-row"
import { ImagesRow } from "@/components/images-row"
import { InlineName } from "@/components/inline-name"
import { originOf, PhotoDialog, type Origin } from "@/components/photo-dialog"
import { PersonAvatar, ShareDialog } from "@/components/share-dialog"
import type { Prompt } from "@/components/prompt-dialog"
import {
  ActionBar,
  ActionButton,
  ActionDivider,
  ActionSpacer,
} from "@/components/ui/action-bar"
import { Button } from "@/components/ui/button"
import { addOurPictures, dropHandlers } from "@/lib/upload"
import { chipClass, cn } from "@/lib/utils"
import {
  createFolder,
  deleteFolder,
  FOLDER_COLORS,
  setFolderColor,
  type FolderColor,
  listPhotos,
  unshareFolder,
  renameFolder,
  thumbUrl,
  updatePhoto,
  type Folder,
  type Photo,
} from "@/lib/library"
import {
  photoDragHandlers,
  usePhotoDrag,
  type DropTarget,
} from "@/lib/photo-drag"
import { createPortal } from "react-dom"

type LibraryProps = {
  /** The folders, or null while they load. */
  folders: Folder[] | null
  /** False when this server has no library (the plain static build). */
  available: boolean
  /** Reload the folder list after a change. */
  onChanged: () => void
  /** Every saved photo, newest first (the Images queue), or null while loading. */
  photos: Photo[] | null
  onPrompt: (prompt: Prompt) => void
  /** Save a new order for the folders, after one is dragged. */
  onReorder: (ids: number[]) => void
  /** Shown above the folders: the drop target on the home screen. */
  children?: React.ReactNode
}

/** How new content arrives in a panel: a short fade and rise. */
const ENTER =
  "animate-in fade-in-0 slide-in-from-bottom-2 duration-300 motion-reduce:animate-none"

const fail = (error: unknown) =>
  toast.error(error instanceof Error ? error.message : String(error))

/** The folders of saved photos, and one folder's photos when it is open. */
export function Library({
  folders,
  available,
  onChanged,
  photos,
  onPrompt,
  onReorder,
  children,
}: LibraryProps) {
  const [openId, setOpenId] = React.useState<number | null>(null)
  const open = folders?.find((folder) => folder.id === openId) ?? null
  /** The photo shown large, by id so it follows renames and moves. */
  const [shownId, setShownId] = React.useState<number | null>(null)
  /** Where the shown photo's thumbnail was, so it opens out of it. */
  const [shownFrom, setShownFrom] = React.useState<Origin | null>(null)
  const show = (photo: Photo, from: Origin) => {
    setShownFrom(from)
    setShownId(photo.id)
  }
  const shown = photos?.find((photo) => photo.id === shownId) ?? null
  /** Images holds only pictures that are in no folder. */
  const loose = photos?.filter((photo) => photo.folderId === null) ?? null
  const [dropping, setDropping] = React.useState(false)
  const imagesInput = React.useRef<HTMLInputElement>(null)
  const drag = usePhotoDrag()

  /** File a photo dragged onto a folder, or onto Images (out of folders). */
  const fileTo = async (photo: Photo, target: Exclude<DropTarget, null>) => {
    const folderId = target === "images" ? null : target
    if (photo.folderId === folderId) return
    const where =
      folderId === null
        ? "Images"
        : (folders?.find((each) => each.id === folderId)?.name ?? "the folder")
    try {
      await updatePhoto(photo.id, { folderId })
      toast.success(`Moved to ${where}`)
      onChanged()
    } catch (error) {
      fail(error)
    }
  }

  /** Add pictures edited here straight into Images. */
  const addToImages = async (files: File[]) => {
    if (files.length === 0) return
    await addOurPictures(files, null, "Images")
    onChanged()
  }

  const newFolder = () =>
    onPrompt({
      title: "New folder",
      initial: "",
      placeholder: "e.g. Friday post",
      confirm: "Create",
      onConfirm: async (name) => {
        try {
          const folder = await createFolder(name)
          onChanged()
          setOpenId(folder.id)
        } catch (error) {
          fail(error)
        }
      },
    })

  const rename = async (folder: Folder, name: string) => {
    try {
      await renameFolder(folder.id, name)
      onChanged()
    } catch (error) {
      fail(error)
    }
  }

  const remove = (folder: Folder) =>
    onPrompt({
      title: `Delete “${folder.name}”?`,
      description:
        folder.count === 0
          ? "The folder is empty."
          : `Its ${folder.count} ${folder.count === 1 ? "photo goes" : "photos go"} back to Images; no photo is deleted.`,
      confirm: "Delete",
      danger: true,
      onConfirm: async () => {
        try {
          await deleteFolder(folder.id)
          if (openId === folder.id) setOpenId(null)
          onChanged()
        } catch (error) {
          fail(error)
        }
      },
    })

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-none">
      <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center gap-8 px-4 pt-8 pb-16 sm:px-6">
        {available && (
          <section
            data-testid="images-panel"
            // A photo held over Images comes out of its folder.
            data-photo-drop="images"
            className={cn(
              "flex flex-col rounded-2xl border bg-background/50 p-4 backdrop-blur-[10px] backdrop-grayscale transition-colors sm:p-5",
              (dropping || drag?.over === "images") && "border-ring bg-input/30"
            )}
            // Dropped here, pictures go into Images, not the editor.
            {...dropHandlers((files) => void addToImages(files), setDropping)}
          >
            <div className="flex items-center gap-2">
              <div
                className={cn(
                  "flex h-10.5 items-center gap-2 rounded-xl px-3.5 leading-none [&>*]:leading-none",
                  chipClass
                )}
              >
                <h2 className="text-sm font-medium">Images</h2>
                {loose && loose.length > 0 && (
                  <span className="text-sm text-muted-foreground tabular-nums">
                    {loose.length}
                  </span>
                )}
              </div>
              <div className="ml-auto flex items-center gap-2">
                <Button
                  variant="outline"
                  size="icon"
                  className="size-10.5 rounded-xl"
                  onClick={() => imagesInput.current?.click()}
                  aria-label="Add images"
                  title="Add images edited here"
                >
                  <ImagePlusIcon />
                </Button>
              </div>
            </div>
            <AnimateSize>
              {loose && loose.length > 0 && (
                <div className={cn("pt-3", ENTER)}>
                  <ImagesRow
                    photos={loose}
                    onSelect={show}
                    onFile={(photo, target) => void fileTo(photo, target)}
                  />
                </div>
              )}
              <input
                ref={imagesInput}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                data-testid="images-input"
                onChange={(event) => {
                  void addToImages([...(event.target.files ?? [])])
                  event.target.value = ""
                }}
              />
            </AnimateSize>
          </section>
        )}
        <div
          data-testid="library-panel"
          className="flex flex-col rounded-2xl border bg-background/50 p-4 backdrop-blur-[10px] backdrop-grayscale sm:p-5"
        >
          <AnimateSize>
            {open ? (
              <div key={`folder-${open.id}`} className={ENTER}>
                <FolderView
                  folder={open}
                  onBack={() => setOpenId(null)}
                  onRename={(name) => rename(open, name)}
                  onDelete={() => remove(open)}
                  onChanged={onChanged}
                  onSelect={show}
                  onFile={(photo, target) => void fileTo(photo, target)}
                  onPrompt={onPrompt}
                />
              </div>
            ) : (
              <div key="folders" className={ENTER}>
                <section className="flex flex-1 flex-col gap-4">
                  <div className="flex items-center gap-2">
                    <div
                      className={cn(
                        "flex h-10.5 items-center gap-2 rounded-xl px-3.5 leading-none [&>*]:leading-none",
                        chipClass
                      )}
                    >
                      <h2 className="text-sm font-medium">Folders</h2>
                      {folders && folders.length > 0 && (
                        <span className="text-sm text-muted-foreground tabular-nums">
                          {folders.length}
                        </span>
                      )}
                    </div>
                    {available && (
                      <Button
                        variant="outline"
                        size="icon"
                        className="ml-auto size-10.5 rounded-xl"
                        onClick={newFolder}
                        aria-label="New folder"
                        title="New folder"
                      >
                        <FolderPlusIcon />
                      </Button>
                    )}
                  </div>
                  {!available ? (
                    <p className="text-sm text-muted-foreground">
                      Folders need the Photo Editor server, and this copy of the
                      app has none.
                    </p>
                  ) : folders === null ? (
                    <p className="text-sm text-muted-foreground">Loading…</p>
                  ) : folders.length === 0 ? null : (
                    <FolderRow
                      folders={folders}
                      onOpen={(folder) => setOpenId(folder.id)}
                      onReorder={onReorder}
                    />
                  )}
                </section>
              </div>
            )}
          </AnimateSize>
        </div>
        {children}
      </div>
      {/* The photo being dragged, under the pointer. */}
      {drag &&
        createPortal(
          <img
            src={drag.thumb}
            alt=""
            className={cn(
              "pointer-events-none fixed z-50 size-20 -translate-x-1/2 -translate-y-1/2 rounded-xl object-cover shadow-2xl ring-2 transition-[rotate,scale] duration-150",
              drag.over === null
                ? "rotate-3 ring-white/40"
                : "scale-90 rotate-0 ring-ring"
            )}
            style={{ left: drag.x, top: drag.y }}
          />,
          document.body
        )}
      <PhotoDialog
        photo={shown}
        from={shownFrom}
        folders={folders ?? []}
        onClose={() => setShownId(null)}
        onChanged={onChanged}
        onPrompt={onPrompt}
      />
    </div>
  )
}

function FolderView({
  folder,
  onBack,
  onRename,
  onDelete,
  onChanged,
  onSelect,
  onFile,
  onPrompt,
}: {
  folder: Folder
  onBack: () => void
  /** Save a new name, typed in place. */
  onRename: (name: string) => void
  onDelete: () => void
  onChanged: () => void
  /** Show one of its photos large. */
  onSelect: (photo: Photo, from: Origin) => void
  /** Hold and drag a photo onto Images to take it out of this folder. */
  onFile: (photo: Photo, target: Exclude<DropTarget, null>) => void
  onPrompt: (prompt: Prompt) => void
}) {
  const [sharing, setSharing] = React.useState(false)
  const held = usePhotoDrag()?.photoId ?? null

  /** Leave an album someone shared with you. */
  const leave = () =>
    onPrompt({
      title: `Leave “${folder.name}”?`,
      description: `It is ${folder.owner.displayName}'s album. Photos you put in it go back to your Images.`,
      confirm: "Leave",
      danger: true,
      onConfirm: async () => {
        try {
          await unshareFolder(folder.id, "me")
          onBack()
          onChanged()
        } catch (error) {
          fail(error)
        }
      },
    })

  const [photos, setPhotos] = React.useState<Photo[] | null>(null)
  const [dropping, setDropping] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)

  const reload = React.useCallback(() => {
    listPhotos(folder.id).then(setPhotos).catch(fail)
  }, [folder.id])

  // Load again whenever the folder's contents may have changed.
  React.useEffect(() => {
    reload()
  }, [reload, folder.count])

  const changed = () => {
    reload()
    onChanged()
  }

  /** Add pictures edited here straight into this folder. */
  const upload = async (files: File[]) => {
    if (files.length === 0) return
    await addOurPictures(files, folder.id, folder.name)
    changed()
  }

  const recolor = async (color: FolderColor) => {
    if (color === folder.color) return
    try {
      await setFolderColor(folder.id, color)
      onChanged()
    } catch (error) {
      fail(error)
    }
  }

  return (
    <section className="flex flex-1 flex-col gap-4">
      <ActionBar label={`Actions for ${folder.name}`}>
        <ActionButton
          icon={<ArrowLeftIcon />}
          label="Back to folders"
          iconOnly
          onClick={onBack}
        />
        <ActionDivider />
        <div className="flex min-w-0 shrink items-center gap-2 px-1.5">
          <FolderIcon
            previews={[]}
            color={folder.color}
            className="-mx-[36px] -my-[28.5px] shrink-0 scale-[0.25]"
          />
          <h2 className="flex min-w-0">
            {folder.mine ? (
              <InlineName
                value={folder.name}
                label="Folder name"
                onSave={onRename}
                className="max-w-48 text-sm font-medium"
                data-testid="folder-name"
              />
            ) : (
              <span
                className="max-w-48 truncate px-1.5 text-sm font-medium"
                data-testid="folder-name"
              >
                {folder.name}
              </span>
            )}
          </h2>
          {!folder.mine && (
            <span
              className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground"
              title={`Shared by ${folder.owner.displayName}`}
            >
              <PersonAvatar person={folder.owner} className="size-5" />@
              {folder.owner.username}
            </span>
          )}
        </div>
        {folder.mine && <ActionDivider />}
        {folder.mine && (
          <div
            className="flex shrink-0 items-center gap-3.5 px-2.5"
            role="radiogroup"
            aria-label="Folder colour"
          >
            {(Object.keys(FOLDER_COLORS) as FolderColor[]).map((color) => (
              <button
                key={color}
                type="button"
                role="radio"
                aria-checked={folder.color === color}
                aria-label={FOLDER_COLORS[color].label}
                title={FOLDER_COLORS[color].label}
                onClick={() => void recolor(color)}
                className={cn(
                  "size-3.5 rounded-full transition-transform outline-none hover:scale-125 focus-visible:ring-2 focus-visible:ring-ring",
                  folder.color === color &&
                    "ring-[1.5px] ring-foreground ring-offset-[1.5px] ring-offset-background"
                )}
                style={{
                  background: `linear-gradient(to bottom, ${FOLDER_COLORS[color].front[0]}, ${FOLDER_COLORS[color].front[1]})`,
                }}
                data-testid={`color-${color}`}
              />
            ))}
          </div>
        )}
        <ActionSpacer />
        <ActionDivider />
        {folder.mine ? (
          <>
            <ActionButton
              icon={
                folder.members.length > 0 ? (
                  <span className="flex -space-x-1.5">
                    {folder.members.slice(0, 3).map((person) => (
                      <PersonAvatar
                        key={person.id}
                        person={person}
                        className="size-5 ring-2 ring-background"
                      />
                    ))}
                  </span>
                ) : (
                  <UsersIcon />
                )
              }
              label="Share"
              onClick={() => setSharing(true)}
            />
            <ActionButton
              icon={<Trash2Icon />}
              label="Delete"
              tone="danger"
              onClick={onDelete}
            />
          </>
        ) : (
          <ActionButton
            icon={<LogOutIcon />}
            label="Leave album"
            tone="danger"
            onClick={leave}
          />
        )}
      </ActionBar>
      {folder.mine && (
        <ShareDialog
          folder={folder}
          open={sharing}
          onOpenChange={setSharing}
          onChanged={onChanged}
        />
      )}

      {/* The body adds photos: tap it (or the + tile), or drop files on it. */}
      <div
        className={cn(
          "flex flex-1 flex-col rounded-xl transition-colors",
          dropping && "bg-input/30 ring-1 ring-ring"
        )}
        // Dropped here, the files go into this folder, not the editor.
        {...dropHandlers((files) => void upload(files), setDropping)}
      >
        {photos === null ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : photos.length === 0 ? (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="flex min-h-32 w-full flex-1 items-center justify-center rounded-xl px-6 text-sm text-muted-foreground hover:bg-muted/40"
          >
            Empty. Save edited photos here from the editor, or drop them here.
          </button>
        ) : (
          // Same size as the Images row: 8rem squares, as many as fit.
          <div
            className="grid grid-cols-[repeat(auto-fill,8rem)] gap-2.5"
            data-testid="photos"
          >
            {photos.map((photo) => (
              <button
                key={photo.id}
                type="button"
                {...photoDragHandlers(
                  { id: photo.id, thumb: thumbUrl(photo.id) },
                  (target) => onFile(photo, target)
                )}
                onClick={(event) =>
                  onSelect(
                    photo,
                    originOf(event.currentTarget.firstElementChild!)
                  )
                }
                className={cn(
                  "group block size-32 touch-pan-y outline-none select-none [-webkit-touch-callout:none]",
                  held === photo.id && "opacity-40"
                )}
                title={photo.name}
                aria-label={photo.name}
              >
                <div className="size-32 overflow-hidden rounded-xl border border-input bg-muted group-focus-visible:ring-2 group-focus-visible:ring-ring">
                  <img
                    src={thumbUrl(photo.id)}
                    alt=""
                    loading="lazy"
                    className="size-full object-cover transition-transform duration-300 group-hover:scale-105 motion-reduce:transition-none"
                  />
                </div>
              </button>
            ))}
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              aria-label="Add photos to this folder"
              title="Add photos edited here"
              className="flex size-32 items-center justify-center rounded-xl border border-dashed border-input text-muted-foreground transition-colors outline-none hover:bg-input/30 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <PlusIcon className="size-6" />
            </button>
          </div>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        data-testid="folder-input"
        onChange={(event) => {
          void upload([...(event.target.files ?? [])])
          event.target.value = ""
        }}
      />
    </section>
  )
}
