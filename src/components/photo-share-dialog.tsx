import * as React from "react"
import { CheckIcon, CopyIcon, Link2Icon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  createPhotoLink,
  deletePhotoLink,
  getPhotoLink,
  linkUrl,
  type Photo,
} from "@/lib/library"

type PhotoShareDialogProps = {
  photo: Photo
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Put text on the clipboard. The clipboard API only works on https pages, so
 * on a plain http address (the dev server on the network) fall back to the
 * older copy command.
 */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement("textarea")
    area.value = text
    area.setAttribute("readonly", "")
    area.style.position = "fixed"
    area.style.opacity = "0"
    // Inside the open dialog, which keeps focus from leaving it.
    ;(document.activeElement?.parentElement ?? document.body).append(area)
    area.select()
    try {
      return document.execCommand("copy")
    } catch {
      return false
    } finally {
      area.remove()
    }
  }
}

const fail = (error: unknown) =>
  toast.error(error instanceof Error ? error.message : String(error))

/**
 * Share one picture by link: anyone who has the link sees the picture (and
 * only it), without signing in, until the link is turned off.
 */
export function PhotoShareDialog({
  photo,
  open,
  onOpenChange,
}: PhotoShareDialogProps) {
  /** The link as last loaded, and for which photo. */
  const [link, setLink] = React.useState<{
    id: number
    token: string | null
  } | null>(null)
  /** The link's token: undefined while loading, null when there is none. */
  const token = link?.id === photo.id ? link.token : undefined
  const setToken = (next: string | null) =>
    setLink({ id: photo.id, token: next })
  const [busy, setBusy] = React.useState(false)
  const [copied, setCopied] = React.useState(false)

  // Load the link each time the dialog opens.
  React.useEffect(() => {
    if (!open) return
    let cancelled = false
    getPhotoLink(photo.id)
      .then((found) => {
        if (!cancelled) setLink({ id: photo.id, token: found })
      })
      .catch((error) => {
        if (!cancelled) setLink({ id: photo.id, token: null })
        fail(error)
      })
    return () => {
      cancelled = true
    }
  }, [open, photo.id])

  const url = token ? linkUrl(token) : ""

  const create = async () => {
    setBusy(true)
    try {
      setToken(await createPhotoLink(photo.id))
    } catch (error) {
      fail(error)
    } finally {
      setBusy(false)
    }
  }

  const turnOff = async () => {
    setBusy(true)
    try {
      await deletePhotoLink(photo.id)
      setToken(null)
      setCopied(false)
      toast.success("Link cancelled")
    } catch (error) {
      fail(error)
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    if (await copyText(url)) {
      setCopied(true)
      toast.success("Link copied")
    } else {
      toast.error("Couldn't copy the link.")
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // Start fresh next time: loading again, nothing copied yet.
        if (!next) {
          setLink(null)
          setCopied(false)
        }
        onOpenChange(next)
      }}
    >
      <DialogContent className="gap-4 sm:max-w-md" showCloseButton={false}>
        {/* Close on its own row, top left, like the photo viewer's. */}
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
        <DialogHeader>
          <DialogTitle>Share this picture</DialogTitle>
          <DialogDescription>
            Anyone with the link can see this picture, without signing in.
            Nothing else in your library.
          </DialogDescription>
        </DialogHeader>

        {token === undefined ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : token === null ? (
          <Button
            className="h-10.5 rounded-xl"
            disabled={busy}
            onClick={() => void create()}
            data-testid="create-link"
          >
            <Link2Icon />
            Create link
          </Button>
        ) : (
          // The link itself stays out of sight: copy it, or end it.
          <div className="grid grid-cols-2 gap-2">
            <Button
              className="h-10.5 rounded-xl"
              onClick={() => void copy()}
              data-testid="copy-link"
            >
              {copied ? <CheckIcon /> : <CopyIcon />}
              Copy link
            </Button>
            <Button
              variant="outline"
              className="h-10.5 rounded-xl text-destructive hover:bg-destructive/10 hover:text-destructive"
              disabled={busy}
              onClick={() => void turnOff()}
              data-testid="turn-off-link"
            >
              Cancel link
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
