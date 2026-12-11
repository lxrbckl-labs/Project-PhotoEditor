import * as React from "react"
import { PlusIcon, SearchIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  personAvatarUrl,
  searchPeople,
  shareFolder,
  unshareFolder,
  type Folder,
  type Person,
} from "@/lib/library"
import { cn } from "@/lib/utils"

const fail = (error: unknown) =>
  toast.error(error instanceof Error ? error.message : String(error))

/** Someone's round profile photo, or their initial. */
export function PersonAvatar({
  person,
  className,
}: {
  person: Person
  className?: string
}) {
  const url = personAvatarUrl(person)
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-input/60 text-[10px] font-medium uppercase",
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
        (person.displayName || person.username).slice(0, 1)
      )}
    </span>
  )
}

/**
 * Share one of your albums: search people by username or name (as in
 * Project-HSPA's people picker) and add them; see who has it and take
 * anyone out. People you add see every photo in it and can add their own.
 */
export function ShareDialog({
  folder,
  open,
  onOpenChange,
  onChanged,
}: {
  folder: Folder
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Reload the library after a change. */
  onChanged: () => void
}) {
  const [text, setText] = React.useState("")
  /** The last answer, with the text it answers: shown only while it matches. */
  const [result, setResult] = React.useState<{
    query: string
    people: Person[]
  } | null>(null)
  const [busy, setBusy] = React.useState<number | null>(null)
  const members = folder.members

  // Look people up a moment after typing stops.
  React.useEffect(() => {
    const query = text.trim()
    if (!query) return
    const timer = setTimeout(() => {
      searchPeople(query)
        .then((people) => setResult({ query, people }))
        .catch(() => {})
    }, 200)
    return () => clearTimeout(timer)
  }, [text])
  const current = result && result.query === text.trim() ? result : null
  const found = current?.people ?? []
  const looked = current !== null

  const add = async (person: Person) => {
    setBusy(person.id)
    try {
      await shareFolder(folder.id, person.id)
      toast.success(`Shared with ${person.displayName}`)
      onChanged()
    } catch (error) {
      fail(error)
    } finally {
      setBusy(null)
    }
  }

  const remove = async (person: Person) => {
    setBusy(person.id)
    try {
      await unshareFolder(folder.id, person.id)
      onChanged()
    } catch (error) {
      fail(error)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setText("")
        onOpenChange(next)
      }}
    >
      <DialogContent className="max-h-[85svh] gap-4 overflow-y-auto overscroll-none sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Share “{folder.name}”</DialogTitle>
          <DialogDescription>
            People you add see every photo in it and can add their own.
          </DialogDescription>
        </DialogHeader>

        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Search by username or name"
            aria-label="Search people"
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            className="h-10 rounded-xl pl-9"
          />
        </div>

        {found.length > 0 && (
          <ul className="flex flex-col overflow-hidden rounded-xl border border-input">
            {found.map((person) => {
              const added = members.some((member) => member.id === person.id)
              return (
                <li
                  key={person.id}
                  className="flex items-center justify-between gap-3 border-b border-input px-3 py-2.5 last:border-b-0"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <PersonAvatar person={person} className="size-7" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm">
                        {person.displayName}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        @{person.username}
                      </span>
                    </span>
                  </span>
                  <Button
                    size="sm"
                    variant={added ? "ghost" : "outline"}
                    disabled={added || busy === person.id}
                    onClick={() => void add(person)}
                  >
                    {added ? (
                      "Added"
                    ) : (
                      <>
                        <PlusIcon />
                        Add
                      </>
                    )}
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
        {looked && found.length === 0 && (
          <p className="text-sm text-muted-foreground">No one by that name.</p>
        )}

        <div className="space-y-2">
          <h3 className="text-xs font-medium text-muted-foreground">
            Shared with
          </h3>
          {members.length === 0 ? (
            <p className="text-sm text-muted-foreground">Only you, so far.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {members.map((person) => (
                <li
                  key={person.id}
                  className="flex items-center justify-between gap-3 rounded-lg px-1 py-1"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <PersonAvatar person={person} className="size-7" />
                    <span className="truncate text-sm">
                      {person.displayName}
                      <span className="ml-1.5 text-xs text-muted-foreground">
                        @{person.username}
                      </span>
                    </span>
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    disabled={busy === person.id}
                    onClick={() => void remove(person)}
                    aria-label={`Stop sharing with ${person.displayName}`}
                    title={`Stop sharing with ${person.displayName}`}
                  >
                    <XIcon />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
