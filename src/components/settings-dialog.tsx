import * as React from "react"
import {
  ArchiveRestoreIcon,
  CameraIcon,
  FileArchiveIcon,
  LogOutIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react"
import { toast } from "sonner"

import { AvatarCrop } from "@/components/avatar-crop"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { InlineName } from "@/components/inline-name"
import { LayoutPicker } from "@/components/layout-picker"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  avatarUrl,
  clearAvatar,
  updateMe,
  uploadAvatar,
  type Position,
  type User,
} from "@/lib/auth"
import { download } from "@/lib/image"
import { runExport, runImport } from "@/lib/transfer"
import { cn } from "@/lib/utils"

const fail = (error: unknown) =>
  toast.error(error instanceof Error ? error.message : String(error))

/** A person's round profile photo, or their initial when there is none. */
export function Avatar({
  user,
  className,
}: {
  user: User
  className?: string
}) {
  const url = avatarUrl(user)
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-input/60 text-xs font-medium uppercase",
        className
      )}
    >
      {url ? (
        <img
          src={url}
          alt=""
          draggable={false}
          className="size-full object-cover"
        />
      ) : (
        (user.displayName || user.username).slice(0, 1)
      )}
    </span>
  )
}

/**
 * Your profile and your settings: profile photo, name, where notifications
 * and your photo appear, and signing out. Passwords are changed on the
 * server (`pnpm users password`), not here.
 */
export function SettingsDialog({
  user,
  open,
  onOpenChange,
  onUser,
  onSignOut,
  onLibraryChanged,
}: {
  user: User
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The account changed: show the new version everywhere. */
  onUser: (user: User) => void
  onSignOut: () => void
  /** Folders or pictures were imported: load them again. */
  onLibraryChanged: () => void
}) {
  const fileRef = React.useRef<HTMLInputElement>(null)
  const zipRef = React.useRef<HTMLInputElement>(null)
  /** An export or import is running; one at a time. */
  const [moving, setMoving] = React.useState<"export" | "import" | null>(null)

  const exportAll = async () => {
    setMoving("export")
    await runExport(user.id, download)
    setMoving(null)
  }

  const importZip = async (archive: File) => {
    setMoving("import")
    const result = await runImport(archive)
    setMoving(null)
    if (result && (result.added > 0 || result.foldersMade > 0))
      onLibraryChanged()
  }
  /** A picture being cropped before it becomes the profile photo. */
  const [cropping, setCropping] = React.useState<File | null>(null)
  const [busyPhoto, setBusyPhoto] = React.useState(false)

  const savePhoto = async (picture: Blob) => {
    setCropping(null)
    setBusyPhoto(true)
    try {
      onUser(await uploadAvatar(picture))
    } catch (error) {
      fail(error)
    } finally {
      setBusyPhoto(false)
    }
  }

  const removePhoto = async () => {
    try {
      onUser(await clearAvatar())
    } catch (error) {
      fail(error)
    }
  }

  const rename = async (displayName: string) => {
    try {
      onUser(await updateMe({ displayName }))
    } catch (error) {
      fail(error)
    }
  }

  const placeToasts = async (toastPosition: Position) => {
    try {
      onUser(await updateMe({ settings: { toastPosition } }))
      // Show where they will appear from now on.
      toast("Notifications will show here.")
    } catch (error) {
      fail(error)
    }
  }

  const placeAvatar = async (avatarPosition: Position) => {
    try {
      onUser(await updateMe({ settings: { avatarPosition } }))
    } catch (error) {
      fail(error)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90svh] gap-0 overflow-y-auto overscroll-none p-0 sm:max-w-md">
        <DialogHeader className="border-b p-5">
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription className="sr-only">
            Your profile and your settings.
          </DialogDescription>
        </DialogHeader>

        {/* Profile: photo and name. */}
        <section className="flex items-center gap-4 border-b p-5">
          {/* Tap the photo: upload a new one, or remove this one. */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                disabled={busyPhoto}
                className="group relative rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label="Profile photo options"
                title="Change profile photo"
              >
                <Avatar user={user} className="size-16 text-xl" />
                <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/50 opacity-0 transition-opacity group-hover:opacity-100 group-data-[state=open]:opacity-100">
                  <CameraIcon className="size-5" />
                </span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-48">
              <DropdownMenuItem onSelect={() => fileRef.current?.click()}>
                <UploadIcon />
                Upload new photo
              </DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                disabled={user.avatar === null}
                onSelect={() => void removePhoto()}
              >
                <Trash2Icon />
                Remove photo
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <div className="min-w-0 flex-1">
            <div className="-ml-1.5 min-w-0">
              <InlineName
                value={user.displayName}
                label="Display name"
                onSave={rename}
                className="max-w-full text-base font-medium"
              />
            </div>
            <p className="truncate text-sm text-muted-foreground">
              @{user.username}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={onSignOut}>
            Sign out
            <LogOutIcon />
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => {
              setCropping(event.target.files?.[0] ?? null)
              event.target.value = ""
            }}
          />
        </section>

        {/* Where notifications and your photo sit: drag them on a little screen. */}
        <section className="space-y-3 border-b p-5">
          <div>
            <h3 className="text-sm font-medium">Layout</h3>
            <p className="text-xs text-muted-foreground">
              Drag notifications and your photo to where you want them. They
              can't share a spot.
            </p>
          </div>
          <LayoutPicker
            places={{
              toast: user.settings.toastPosition,
              avatar: user.settings.avatarPosition,
            }}
            render={{
              toast: (
                <span className="block h-3 w-12 rounded-full bg-foreground shadow-sm" />
              ),
              avatar: <Avatar user={user} className="size-7 text-[10px]" />,
            }}
            onMove={(piece, position) =>
              void (piece === "toast"
                ? placeToasts(position)
                : placeAvatar(position))
            }
          />
        </section>

        {/* Your library as one zip: take it out, or bring one back in. */}
        <section className="space-y-3 p-5">
          <div>
            <h3 className="text-sm font-medium">Your library</h3>
            <p className="text-xs text-muted-foreground">
              Export your folders and pictures as one zip, or import one.
              Folders you already have are filled in, and pictures already saved
              are skipped, so nothing is doubled.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="outline"
              className="h-10.5 rounded-xl"
              disabled={moving !== null}
              onClick={() => void exportAll()}
            >
              <FileArchiveIcon />
              {moving === "export" ? "Exporting…" : "Export"}
            </Button>
            <Button
              variant="outline"
              className="h-10.5 rounded-xl"
              disabled={moving !== null}
              onClick={() => zipRef.current?.click()}
            >
              <ArchiveRestoreIcon />
              {moving === "import" ? "Importing…" : "Import"}
            </Button>
          </div>
          <input
            ref={zipRef}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            data-testid="import-input"
            onChange={(event) => {
              const archive = event.target.files?.[0]
              event.target.value = ""
              if (archive) void importZip(archive)
            }}
          />
        </section>
      </DialogContent>
      {cropping && (
        <AvatarCrop
          file={cropping}
          onCancel={() => setCropping(null)}
          onDone={(picture) => void savePhoto(picture)}
        />
      )}
    </Dialog>
  )
}
