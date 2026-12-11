import * as React from "react"
import { CameraIcon, KeyRoundIcon, LogOutIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"

import { InlineName } from "@/components/inline-name"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  avatarUrl,
  changePassword,
  clearAvatar,
  TOAST_POSITIONS,
  updateMe,
  uploadAvatar,
  type ToastPosition,
  type User,
} from "@/lib/auth"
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

const POSITION_LABEL: Record<ToastPosition, string> = {
  "top-left": "Top left",
  "top-center": "Top middle",
  "top-right": "Top right",
  "bottom-left": "Bottom left",
  "bottom-center": "Bottom middle",
}

/**
 * Your profile and your settings: profile photo, name, where notifications
 * appear, password, and signing out.
 */
export function SettingsDialog({
  user,
  open,
  onOpenChange,
  onUser,
  onSignOut,
}: {
  user: User
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The account changed: show the new version everywhere. */
  onUser: (user: User) => void
  onSignOut: () => void
}) {
  const fileRef = React.useRef<HTMLInputElement>(null)
  const [busyPhoto, setBusyPhoto] = React.useState(false)
  const [current, setCurrent] = React.useState("")
  const [next, setNext] = React.useState("")
  const [savingPassword, setSavingPassword] = React.useState(false)

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return
    setBusyPhoto(true)
    try {
      onUser(await uploadAvatar(file))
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

  const place = async (toastPosition: ToastPosition) => {
    try {
      onUser(await updateMe({ settings: { toastPosition } }))
      // Show where they will appear from now on.
      toast("Notifications will show here.")
    } catch (error) {
      fail(error)
    }
  }

  const savePassword = async (event: React.FormEvent) => {
    event.preventDefault()
    if (savingPassword) return
    setSavingPassword(true)
    try {
      await changePassword(current, next)
      setCurrent("")
      setNext("")
      toast.success("Password changed. Other devices are signed out.")
    } catch (error) {
      fail(error)
    } finally {
      setSavingPassword(false)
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
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={busyPhoto}
            className="group relative rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Change profile photo"
            title="Change profile photo"
          >
            <Avatar user={user} className="size-16 text-xl" />
            <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/50 opacity-0 transition-opacity group-hover:opacity-100">
              <CameraIcon className="size-5" />
            </span>
          </button>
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
          {user.avatar !== null && (
            <Button
              variant="outline"
              size="icon"
              className="size-8"
              onClick={() => void removePhoto()}
              aria-label="Remove profile photo"
              title="Remove profile photo"
            >
              <Trash2Icon />
            </Button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => {
              void pickPhoto(event.target.files?.[0])
              event.target.value = ""
            }}
          />
        </section>

        {/* Where notifications appear: pick a spot on a little screen. */}
        <section className="space-y-3 border-b p-5">
          <div>
            <h3 className="text-sm font-medium">Notifications</h3>
            <p className="text-xs text-muted-foreground">
              Where messages pop up on your screen.
            </p>
          </div>
          <div
            role="radiogroup"
            aria-label="Notification position"
            className="grid aspect-[16/9] w-full grid-cols-3 grid-rows-2 gap-2 rounded-xl border border-input bg-input/20 p-2"
          >
            {TOAST_POSITIONS.map((position) => {
              const chosen = user.settings.toastPosition === position
              const [vertical, horizontal] = position.split("-")
              return (
                <button
                  key={position}
                  type="button"
                  role="radio"
                  aria-checked={chosen}
                  aria-label={POSITION_LABEL[position]}
                  title={POSITION_LABEL[position]}
                  onClick={() => void place(position)}
                  className={cn(
                    "flex rounded-lg p-2 transition-colors outline-none hover:bg-input/40 focus-visible:ring-2 focus-visible:ring-ring",
                    vertical === "top" ? "items-start" : "items-end",
                    horizontal === "left"
                      ? "justify-start"
                      : horizontal === "right"
                        ? "justify-end"
                        : "justify-center",
                    chosen && "bg-input/40"
                  )}
                >
                  <span
                    className={cn(
                      "h-2.5 w-10 rounded-full transition-colors",
                      chosen ? "bg-foreground" : "bg-muted-foreground/40"
                    )}
                  />
                </button>
              )
            })}
            {/* Bottom right is where your profile photo sits. */}
            <span
              className="flex items-end justify-end p-1.5 opacity-60"
              title="Your profile photo is here"
            >
              <Avatar user={user} className="size-5 text-[10px]" />
            </span>
          </div>
        </section>

        {/* Password. */}
        <form onSubmit={savePassword} className="space-y-3 border-b p-5">
          <h3 className="text-sm font-medium">Password</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="current-password" className="text-xs">
                Current
              </Label>
              <Input
                id="current-password"
                type="password"
                autoComplete="current-password"
                value={current}
                onChange={(event) => setCurrent(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-password" className="text-xs">
                New (8 or more)
              </Label>
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                value={next}
                onChange={(event) => setNext(event.target.value)}
              />
            </div>
          </div>
          <Button
            type="submit"
            variant="outline"
            size="sm"
            disabled={savingPassword || !current || next.length < 8}
          >
            <KeyRoundIcon />
            {savingPassword ? "Changing…" : "Change password"}
          </Button>
        </form>

        <div className="flex justify-end p-5">
          <Button variant="outline" size="sm" onClick={onSignOut}>
            <LogOutIcon />
            Sign out
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
