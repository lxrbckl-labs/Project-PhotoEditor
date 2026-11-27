import * as React from "react"
import { toast } from "sonner"

import { Dropzone } from "@/components/dropzone"
import { Editor, type Photo } from "@/components/editor"
import { Toaster } from "@/components/ui/sonner"
import { loadImage } from "@/lib/image"

let nextId = 1

export function App() {
  const [photo, setPhoto] = React.useState<Photo | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [dragging, setDragging] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const current = React.useRef<Photo | null>(null)

  const open = React.useCallback(async (file: File) => {
    setBusy(true)
    try {
      const bitmap = await loadImage(file)
      const previous = current.current
      const next = { id: nextId++, name: file.name, bitmap }
      current.current = next
      setPhoto(next)
      previous?.bitmap.close()
    } catch {
      toast.error("This browser could not open that file as a photo.")
    } finally {
      setBusy(false)
    }
  }, [])

  // Drop and paste work anywhere in the window, with or without a photo open.
  React.useEffect(() => {
    const hasFiles = (event: DragEvent) =>
      event.dataTransfer?.types.includes("Files") ?? false
    const over = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      setDragging(true)
    }
    const leave = (event: DragEvent) => {
      if (event.relatedTarget === null) setDragging(false)
    }
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      setDragging(false)
      const file = event.dataTransfer?.files[0]
      if (file) void open(file)
    }
    const paste = (event: ClipboardEvent) => {
      const file = event.clipboardData?.files[0]
      if (file) void open(file)
    }
    window.addEventListener("dragover", over)
    window.addEventListener("dragleave", leave)
    window.addEventListener("drop", drop)
    window.addEventListener("paste", paste)
    return () => {
      window.removeEventListener("dragover", over)
      window.removeEventListener("dragleave", leave)
      window.removeEventListener("drop", drop)
      window.removeEventListener("paste", paste)
    }
  }, [open])

  return (
    <div className="flex h-svh flex-col bg-background text-foreground">
      <header className="flex items-center gap-2 border-b px-4 py-3">
        <span className="size-2.5 rounded-full bg-orange-400 shadow-[0_0_10px_2px_rgba(251,146,60,0.7)]" />
        <h1 className="text-sm font-medium tracking-tight">Nightglow</h1>
      </header>

      {photo ? (
        <Editor
          key={photo.id}
          photo={photo}
          onPick={() => inputRef.current?.click()}
        />
      ) : (
        <Dropzone active={dragging} busy={busy} onFile={open} />
      )}

      {photo && dragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background/80 text-sm font-medium">
          Drop to replace the photo
        </div>
      )}

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void open(file)
          event.target.value = ""
        }}
      />
      <Toaster position="top-center" />
    </div>
  )
}

export default App
