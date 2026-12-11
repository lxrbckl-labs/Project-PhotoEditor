import * as React from "react"
import {
  ArrowLeftIcon,
  DownloadIcon,
  FolderIcon,
  FolderPlusIcon,
  ImageUpIcon,
  MoreHorizontalIcon,
  PencilIcon,
  SparklesIcon,
  Trash2Icon,
  FolderInputIcon,
} from "lucide-react"
import { toast } from "sonner"

import type { Prompt } from "@/components/prompt-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { formatBytes } from "@/lib/format"
import { download } from "@/lib/image"
import {
  createFolder,
  deleteFolder,
  deletePhoto,
  fetchPhoto,
  listPhotos,
  renameFolder,
  storePhoto,
  thumbUrl,
  updatePhoto,
  type Folder,
  type Photo,
} from "@/lib/library"

type LibraryProps = {
  /** The folders, or null while they load. */
  folders: Folder[] | null
  /** False when this server has no library (the plain static build). */
  available: boolean
  /** Reload the folder list after a change. */
  onChanged: () => void
  /** Open stored photos in the editor. Edited ones open with the glow off. */
  onOpen: (photos: { file: File; edited: boolean }[]) => void
  onPrompt: (prompt: Prompt) => void
  /** Shown above the folders: the drop target on the home screen. */
  children?: React.ReactNode
}

const fail = (error: unknown) =>
  toast.error(error instanceof Error ? error.message : String(error))

/** The folders of saved photos, and one folder's photos when it is open. */
export function Library({
  folders,
  available,
  onChanged,
  onOpen,
  onPrompt,
  children,
}: LibraryProps) {
  const [openId, setOpenId] = React.useState<number | null>(null)
  const open = folders?.find((folder) => folder.id === openId) ?? null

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

  const rename = (folder: Folder) =>
    onPrompt({
      title: "Rename folder",
      initial: folder.name,
      confirm: "Rename",
      onConfirm: async (name) => {
        try {
          await renameFolder(folder.id, name)
          onChanged()
        } catch (error) {
          fail(error)
        }
      },
    })

  const remove = (folder: Folder) =>
    onPrompt({
      title: `Delete “${folder.name}”?`,
      description:
        folder.count === 0
          ? "The folder is empty."
          : `Its ${folder.count} ${folder.count === 1 ? "photo is" : "photos are"} deleted with it. This cannot be undone.`,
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
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center gap-8 px-4 py-8 sm:px-6">
        <div
          data-testid="library-panel"
          className="flex flex-col rounded-2xl border p-4 sm:p-5"
        >
          {open ? (
            <FolderView
              folder={open}
              folders={folders ?? []}
              onBack={() => setOpenId(null)}
              onRename={() => rename(open)}
              onDelete={() => remove(open)}
              onChanged={onChanged}
              onOpen={onOpen}
              onPrompt={onPrompt}
            />
          ) : (
            <section className="flex flex-1 flex-col gap-4">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-medium">Folders</h2>
                {available && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="ml-auto"
                    onClick={newFolder}
                  >
                    <FolderPlusIcon />
                    New folder
                  </Button>
                )}
              </div>
              {!available ? (
                <p className="text-sm text-muted-foreground">
                  Folders need the Photo Editor server, and this copy of the app
                  has none.
                </p>
              ) : folders === null ? (
                <p className="text-sm text-muted-foreground">Loading…</p>
              ) : folders.length === 0 ? (
                <button
                  type="button"
                  onClick={newFolder}
                  className="flex min-h-32 w-full flex-1 items-center justify-center rounded-xl px-6 text-sm text-muted-foreground hover:bg-muted/40"
                >
                  No folders yet. Make one to keep photos for upcoming posts.
                </button>
              ) : (
                <div
                  className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
                  data-testid="folders"
                >
                  {folders.map((folder) => (
                    <FolderCard
                      key={folder.id}
                      folder={folder}
                      onOpen={() => setOpenId(folder.id)}
                      onRename={() => rename(folder)}
                      onDelete={() => remove(folder)}
                    />
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
        {children}
      </div>
    </div>
  )
}

function FolderCard({
  folder,
  onOpen,
  onRename,
  onDelete,
}: {
  folder: Folder
  onOpen: () => void
  onRename: () => void
  onDelete: () => void
}) {
  return (
    <div className="group relative overflow-hidden rounded-xl border bg-card">
      <button
        type="button"
        onClick={onOpen}
        className="block w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="flex aspect-[4/3] items-center justify-center bg-muted">
          {folder.cover === null ? (
            <FolderIcon className="size-8 text-muted-foreground" />
          ) : (
            <img
              src={thumbUrl(folder.cover)}
              alt=""
              loading="lazy"
              className="size-full object-cover"
            />
          )}
        </div>
        <div className="px-3 py-2">
          <p className="truncate text-sm font-medium">{folder.name}</p>
          <p className="text-xs text-muted-foreground">
            {folder.count} {folder.count === 1 ? "photo" : "photos"}
          </p>
        </div>
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="secondary"
            size="icon"
            className="absolute top-2 right-2 size-7 opacity-80 data-[state=open]:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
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

function FolderView({
  folder,
  folders,
  onBack,
  onRename,
  onDelete,
  onChanged,
  onOpen,
  onPrompt,
}: {
  folder: Folder
  folders: Folder[]
  onBack: () => void
  onRename: () => void
  onDelete: () => void
  onChanged: () => void
  onOpen: LibraryProps["onOpen"]
  onPrompt: LibraryProps["onPrompt"]
}) {
  const [photos, setPhotos] = React.useState<Photo[] | null>(null)
  const [uploading, setUploading] = React.useState(0)
  const [opening, setOpening] = React.useState(false)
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

  const upload = async (files: File[]) => {
    if (files.length === 0) return
    setUploading(files.length)
    for (const file of files) {
      try {
        await storePhoto(folder.id, file, file.name, false)
      } catch (error) {
        fail(error)
      } finally {
        setUploading((count) => count - 1)
      }
    }
    changed()
  }

  const openInEditor = async (list: Photo[]) => {
    if (opening || list.length === 0) return
    setOpening(true)
    try {
      const files = []
      for (const photo of list)
        files.push({ file: await fetchPhoto(photo), edited: photo.edited })
      onOpen(files)
    } catch (error) {
      fail(error)
    } finally {
      setOpening(false)
    }
  }

  const save = async (photo: Photo) => {
    try {
      await download(await fetchPhoto(photo), photo.name)
    } catch (error) {
      fail(error)
    }
  }

  const rename = (photo: Photo) =>
    onPrompt({
      title: "Rename photo",
      initial: photo.name,
      confirm: "Rename",
      onConfirm: async (name) => {
        try {
          await updatePhoto(photo.id, { name })
          changed()
        } catch (error) {
          fail(error)
        }
      },
    })

  const move = async (photo: Photo, target: Folder) => {
    try {
      await updatePhoto(photo.id, { folderId: target.id })
      toast.success(`Moved to ${target.name}`)
      changed()
    } catch (error) {
      fail(error)
    }
  }

  const remove = (photo: Photo) =>
    onPrompt({
      title: `Delete “${photo.name}”?`,
      description: "This cannot be undone.",
      confirm: "Delete",
      danger: true,
      onConfirm: async () => {
        try {
          await deletePhoto(photo.id)
          changed()
        } catch (error) {
          fail(error)
        }
      },
    })

  const others = folders.filter((other) => other.id !== folder.id)

  return (
    <section className="flex flex-1 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeftIcon />
          Folders
        </Button>
        <h2 className="truncate text-sm font-medium" data-testid="folder-name">
          {folder.name}
        </h2>
        <span className="text-xs text-muted-foreground">
          {folder.count} {folder.count === 1 ? "photo" : "photos"}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={uploading > 0}
            onClick={() => inputRef.current?.click()}
          >
            <ImageUpIcon />
            {uploading > 0 ? `Adding ${uploading}…` : "Add photos"}
          </Button>
          {photos && photos.length > 0 && (
            <Button
              size="sm"
              disabled={opening}
              onClick={() => openInEditor(photos)}
            >
              <SparklesIcon />
              {opening ? "Opening…" : "Open all in editor"}
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Folder options">
                <MoreHorizontalIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onRename}>
                <PencilIcon />
                Rename folder
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                <Trash2Icon />
                Delete folder
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {photos === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : photos.length === 0 ? (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="flex min-h-32 w-full flex-1 items-center justify-center rounded-xl px-6 text-sm text-muted-foreground hover:bg-muted/40"
        >
          Empty. Save edited photos here from the editor, or add photos.
        </button>
      ) : (
        <div
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
          data-testid="photos"
        >
          {photos.map((photo) => (
            <div
              key={photo.id}
              className="group relative overflow-hidden rounded-xl border bg-card"
            >
              <button
                type="button"
                onClick={() => openInEditor([photo])}
                className="block w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                title="Open in editor"
              >
                <div className="aspect-square bg-muted">
                  <img
                    src={thumbUrl(photo.id)}
                    alt=""
                    loading="lazy"
                    className="size-full object-cover"
                  />
                </div>
                <div className="px-3 py-2">
                  <p className="truncate text-xs font-medium">{photo.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatBytes(photo.bytes)}
                    {photo.edited ? " · edited" : ""}
                  </p>
                </div>
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="secondary"
                    size="icon"
                    className="absolute top-2 right-2 size-7 opacity-80 data-[state=open]:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                    aria-label={`More for ${photo.name}`}
                  >
                    <MoreHorizontalIcon />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => openInEditor([photo])}>
                    <SparklesIcon />
                    Open in editor
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => save(photo)}>
                    <DownloadIcon />
                    Download
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => rename(photo)}>
                    <PencilIcon />
                    Rename
                  </DropdownMenuItem>
                  {others.length > 0 && (
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger>
                        <FolderInputIcon />
                        Move to
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent>
                        {others.map((other) => (
                          <DropdownMenuItem
                            key={other.id}
                            onSelect={() => move(photo, other)}
                          >
                            {other.name}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => remove(photo)}
                  >
                    <Trash2Icon />
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ))}
        </div>
      )}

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
