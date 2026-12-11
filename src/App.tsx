import * as React from "react"
import { toast } from "sonner"

import { Dropzone } from "@/components/dropzone"
import { Editor, type Patch } from "@/components/editor"
import { Filmstrip } from "@/components/filmstrip"
import { Toaster } from "@/components/ui/sonner"
import { clampQuality, formatFor } from "@/lib/format"
import { download, loadImage } from "@/lib/image"
import { createItem, exportAll, restoreItem, type Item } from "@/lib/items"
import { loadSession, saveSession, toStored } from "@/lib/session"

const QUALITY_KEY = "nightglow.quality"

/** The Quality slider as last left, or lossless the first time. */
function storedQuality(): number {
  try {
    const saved = window.localStorage.getItem(QUALITY_KEY)
    return saved === null ? 100 : clampQuality(Number(saved))
  } catch {
    return 100
  }
}

export function App() {
  const [items, setItems] = React.useState<Item[]>([])
  const [selectedId, setSelectedId] = React.useState<number | null>(null)
  /** The selected photo's decoded pixels. Only one photo is held at a time. */
  const [current, setCurrent] = React.useState<{
    id: number
    bitmap: ImageBitmap
  } | null>(null)
  const [opening, setOpening] = React.useState(0)
  const [dragging, setDragging] = React.useState(false)
  const [applyAll, setApplyAll] = React.useState(false)
  const [savingAll, setSavingAll] = React.useState<number | null>(null)
  const [quality, setQuality] = React.useState(storedQuality)

  // Remember the Quality slider between visits.
  React.useEffect(() => {
    try {
      window.localStorage.setItem(QUALITY_KEY, String(quality))
    } catch {
      // Private browsing can refuse storage. The slider still works.
    }
  }, [quality])
  const inputRef = React.useRef<HTMLInputElement>(null)
  /** False until the saved batch has been brought back, so it is not overwritten. */
  const [restored, setRestored] = React.useState(false)

  // Bring back the batch from before a refresh, if it is under a day old.
  React.useEffect(() => {
    let cancelled = false
    const restore = async () => {
      const session = await loadSession()
      if (!session || cancelled) return
      setOpening((count) => count + session.items.length)
      const back: Item[] = []
      for (const stored of session.items) {
        try {
          back.push(await restoreItem(stored))
        } catch {
          // A photo this browser can no longer open is left behind.
        } finally {
          setOpening((count) => count - 1)
        }
      }
      if (cancelled || back.length === 0) return
      setItems((list) => [...back, ...list])
      setSelectedId((id) => id ?? (back[session.selected] ?? back[0]).id)
      setApplyAll(session.applyAll)
    }
    restore()
      .catch(() => {
        // Storage unavailable (private browsing). Start empty.
      })
      .finally(() => {
        if (!cancelled) setRestored(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Keep the batch saved for a day, a moment after each change.
  React.useEffect(() => {
    if (!restored) return
    const timer = setTimeout(() => {
      saveSession(toStored(items, selectedId, applyAll)).catch(() => {
        // Storage full or unavailable. The app keeps working without it.
      })
    }, 400)
    return () => clearTimeout(timer)
  }, [restored, items, selectedId, applyAll])

  const selected = items.find((item) => item.id === selectedId) ?? null
  const selectedFile = selected?.file ?? null

  /** Add photos to the batch, one at a time so memory stays flat. */
  const add = React.useCallback(async (files: File[]) => {
    if (files.length === 0) return
    setOpening((count) => count + files.length)
    let failed = 0
    for (const file of files) {
      try {
        const item = await createItem(file)
        setItems((list) => [...list, item])
        setSelectedId((id) => id ?? item.id)
      } catch {
        failed++
      } finally {
        setOpening((count) => count - 1)
      }
    }
    if (failed > 0) {
      toast.error(
        failed === 1
          ? "This browser could not open one file as a photo."
          : `This browser could not open ${failed} files as photos.`
      )
    }
  }, [])

  const patch = React.useCallback(
    (change: Patch, all: boolean) => {
      setItems((list) =>
        list.map((item) =>
          all || item.id === selectedId
            ? {
                ...item,
                ...(typeof change === "function" ? change(item) : change),
              }
            : item
        )
      )
    },
    [selectedId]
  )

  const remove = (id: number) => {
    const index = items.findIndex((item) => item.id === id)
    if (index < 0) return
    URL.revokeObjectURL(items[index].thumb)
    const rest = items.filter((item) => item.id !== id)
    setItems(rest)
    if (id === selectedId) {
      setSelectedId(rest[Math.min(index, rest.length - 1)]?.id ?? null)
    }
  }

  const saveAll = async () => {
    if (savingAll !== null) return
    setSavingAll(0)
    try {
      await download(
        await exportAll(items, formatFor(quality), setSavingAll),
        "nightglow.zip"
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSavingAll(null)
    }
  }

  // Decode the selected photo, and let go of the one shown before.
  React.useEffect(() => {
    if (selectedId === null || !selectedFile) return
    let cancelled = false
    let bitmap: ImageBitmap | null = null
    loadImage(selectedFile)
      .then((decoded) => {
        if (cancelled) {
          decoded.close()
          return
        }
        bitmap = decoded
        setCurrent({ id: selectedId, bitmap: decoded })
      })
      .catch(() => toast.error("Could not open that photo."))
    return () => {
      cancelled = true
      setCurrent(null)
      bitmap?.close()
    }
  }, [selectedId, selectedFile])

  // Drop and paste work anywhere in the window, with or without photos open.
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
      void add([...(event.dataTransfer?.files ?? [])])
    }
    const paste = (event: ClipboardEvent) => {
      void add([...(event.clipboardData?.files ?? [])])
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
  }, [add])

  const pick = () => inputRef.current?.click()

  return (
    <div className="flex h-svh flex-col bg-background text-foreground">
      <header className="flex items-center gap-2 border-b px-4 py-3">
        <span className="size-2.5 rounded-full bg-orange-400 shadow-[0_0_10px_2px_rgba(251,146,60,0.7)]" />
        <h1 className="text-sm font-medium tracking-tight">Photo Editor</h1>
        {opening > 0 && (
          <span className="ml-auto text-xs text-muted-foreground">
            Opening {opening} {opening === 1 ? "photo" : "photos"}…
          </span>
        )}
      </header>

      {selected ? (
        <>
          <Editor
            key={selected.id}
            item={selected}
            bitmap={current?.id === selected.id ? current.bitmap : null}
            count={items.length}
            applyAll={applyAll}
            onApplyAll={setApplyAll}
            onPatch={patch}
            quality={quality}
            onQuality={setQuality}
            savingAll={savingAll}
            onSaveAll={saveAll}
          />
          <Filmstrip
            items={items}
            selectedId={selected.id}
            onSelect={setSelectedId}
            onRemove={remove}
            onAdd={pick}
          />
        </>
      ) : (
        <Dropzone active={dragging} busy={opening > 0} onPick={pick} />
      )}

      {selected && dragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background/80 text-sm font-medium">
          Drop to add photos
        </div>
      )}

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        data-testid="file-input"
        onChange={(event) => {
          void add([...(event.target.files ?? [])])
          event.target.value = ""
        }}
      />
      <Toaster position="top-center" />
    </div>
  )
}

export default App
