import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * A name you tap to edit, in place of a Rename button. Tap it and it becomes
 * a text box with the name selected; Enter or tapping away saves, Escape
 * puts it back. An empty name is not saved.
 */
export function InlineName({
  value,
  onSave,
  label,
  className,
  ...rest
}: {
  value: string
  /** Called with the new name when it changed and is not empty. */
  onSave: (name: string) => Promise<void> | void
  /** What is being named, for screen readers ("Folder name"). */
  label: string
  className?: string
} & Omit<React.HTMLAttributes<HTMLElement>, "onChange">) {
  const [editing, setEditing] = React.useState(false)
  const [draft, setDraft] = React.useState(value)
  const done = React.useRef(false)

  const start = () => {
    done.current = false
    setDraft(value)
    setEditing(true)
  }

  const finish = (save: boolean) => {
    if (done.current) return
    done.current = true
    setEditing(false)
    const name = draft.trim()
    if (save && name && name !== value) void onSave(name)
  }

  if (editing)
    return (
      <input
        autoFocus
        aria-label={label}
        value={draft}
        maxLength={120}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={(event) => event.target.select()}
        onBlur={() => finish(true)}
        onKeyDown={(event) => {
          if (event.key === "Enter") finish(true)
          if (event.key === "Escape") {
            event.stopPropagation()
            finish(false)
          }
        }}
        className={cn(
          "min-w-0 rounded-md bg-input/40 px-1.5 py-0.5 ring-1 ring-ring outline-none",
          className
        )}
      />
    )

  return (
    <button
      type="button"
      onClick={start}
      title="Tap to rename"
      aria-label={`${label}: ${value}. Tap to rename`}
      className={cn(
        "min-w-0 cursor-text truncate rounded-md px-1.5 py-0.5 text-left outline-none hover:bg-input/40 focus-visible:ring-1 focus-visible:ring-ring",
        className
      )}
      {...rest}
    >
      {value}
    </button>
  )
}
