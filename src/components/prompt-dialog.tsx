import * as React from "react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"

/**
 * What a prompt asks for. With `initial` it asks for a name; without, it only
 * asks to confirm. `danger` makes the confirm button red.
 */
export type Prompt = {
  title: string
  description?: string
  initial?: string
  placeholder?: string
  confirm: string
  danger?: boolean
  /** Runs on confirm with the name typed, or "" for a plain confirm. */
  onConfirm: (value: string) => Promise<void> | void
}

/** One dialog for every "name this" and "are you sure" in the app. */
export function PromptDialog({
  prompt,
  onClose,
}: {
  prompt: Prompt | null
  onClose: () => void
}) {
  const [value, setValue] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const asksName = prompt?.initial !== undefined

  // Start from the prompt's own text each time a new prompt opens.
  const [shown, setShown] = React.useState<Prompt | null>(null)
  if (prompt !== shown) {
    setShown(prompt)
    if (prompt) setValue(prompt.initial ?? "")
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!prompt || busy || (asksName && !value.trim())) return
    setBusy(true)
    try {
      await prompt.onConfirm(value.trim())
      onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={prompt !== null} onOpenChange={(open) => !open && onClose()}>
      {/* Kept small and plain: a short question, two equal buttons. */}
      <DialogContent className="gap-0 p-5 sm:max-w-xs" showCloseButton={false}>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader className="gap-1 text-center">
            <DialogTitle className="text-base">{prompt?.title}</DialogTitle>
            {prompt?.description ? (
              <DialogDescription>{prompt.description}</DialogDescription>
            ) : (
              <DialogDescription className="sr-only">
                {prompt?.title}
              </DialogDescription>
            )}
          </DialogHeader>
          {asksName && (
            <Input
              autoFocus
              value={value}
              placeholder={prompt?.placeholder}
              maxLength={120}
              onChange={(event) => setValue(event.target.value)}
              onFocus={(event) => event.target.select()}
            />
          )}
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-10.5 rounded-xl"
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant={prompt?.danger ? "destructive" : "default"}
              className="h-10.5 rounded-xl"
              disabled={busy || (asksName && !value.trim())}
            >
              {prompt?.confirm}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
