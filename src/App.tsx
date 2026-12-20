import * as React from "react"
import { toast } from "sonner"

import { Editor, type Patch } from "@/components/editor"
import { Filmstrip } from "@/components/filmstrip"
import { Library } from "@/components/library"
import { PromptDialog, type Prompt } from "@/components/prompt-dialog"
import { Avatar, SettingsDialog } from "@/components/settings-dialog"
import { VideoStudio } from "@/components/video-studio"
import { clampQuality, formatFor } from "@/lib/format"
import { download, loadImage } from "@/lib/image"
import {
  createItem,
  exportAll,
  exportName,
  renderEach,
  restoreItem,
  type Item,
} from "@/lib/items"
import {
  createFolder,
  DuplicateError,
  isSaved,
  listAllPhotos,
  listFolders,
  reorderFolders,
  storePhoto,
  type Folder,
  type Photo,
} from "@/lib/library"
import type { Position, User } from "@/lib/auth"
import { chipClass, cn } from "@/lib/utils"
import { loadSession, saveSession, toStored } from "@/lib/session"
import { readStamp } from "../shared/marker.ts"

const QUALITY_KEY = "nightglow.quality"
const MODE_KEY = "nightglow.mode"

/** The two sides of the app: editing photos, or making a video. */
type Mode = "photos" | "video"

function storedMode(): Mode {
  try {
    return window.localStorage.getItem(MODE_KEY) === "video"
      ? "video"
      : "photos"
  } catch {
    return "photos"
  }
}

/** Where each screen spot is, for the profile photo. */
const SPOT: Record<Position, string> = {
  "top-left": "top-3 left-3",
  "top-center": "top-3 left-1/2 -translate-x-1/2",
  "top-right": "top-3 right-3",
  "bottom-left": "bottom-3 left-3",
  "bottom-center": "bottom-3 left-1/2 -translate-x-1/2",
  "bottom-right": "bottom-3 right-3",
}

/** The Quality slider as last left, or lossless the first time. */
function storedQuality(): number {
  try {
    const saved = window.localStorage.getItem(QUALITY_KEY)
    return saved === null ? 100 : clampQuality(Number(saved))
  } catch {
    return 100
  }
}

type AppProps = {
  /** Whoever is signed in. */
  user: User
  /** Their account changed (settings, photo, name). */
  onUser: (user: User) => void
  onSignOut: () => void
}

export function App({ user, onUser, onSignOut }: AppProps) {
  const [settingsOpen, setSettingsOpen] = React.useState(false)
  const [items, setItems] = React.useState<Item[]>([])
  const [selectedId, setSelectedId] = React.useState<number | null>(null)
  /** The selected photo's decoded pixels. Only one photo is held at a time. */
  const [current, setCurrent] = React.useState<{
    id: number
    bitmap: ImageBitmap
  } | null>(null)
  const [opening, setOpening] = React.useState(0)
  const [dragging, setDragging] = React.useState(false)
  /** Photos or Video: which side of the app is showing. */ const [
    mode,
    setMode,
  ] = React.useState<Mode>(storedMode)
  const modeRef = React.useRef(mode)
  React.useEffect(() => {
    modeRef.current = mode
    try {
      window.localStorage.setItem(MODE_KEY, mode)
    } catch {
      // Not remembered; it still works for now.
    }
  }, [mode])
  const [applyAll, setApplyAll] = React.useState(false)
  const [savingAll, setSavingAll] = React.useState<number | null>(null)
  const [quality, setQuality] = React.useState(storedQuality)
  /** The library's folders, null while loading. */
  const [folders, setFolders] = React.useState<Folder[] | null>(null)
  /** False when the server has no library, as on the plain static build. */
  const [libraryUp, setLibraryUp] = React.useState(true)
  const [storing, setStoring] = React.useState<number | null>(null)
  const [prompt, setPrompt] = React.useState<Prompt | null>(null)
  /** Every saved photo, newest first (the Images queue), null while loading. */
  const [photos, setPhotos] = React.useState<Photo[] | null>(null)
  /** The latest photos and batch, for checks inside long-lived callbacks. */
  const photosRef = React.useRef<Photo[] | null>(null)
  const itemsRef = React.useRef<Item[]>([])

  /** Load the folders and the Images queue again. */
  const refreshFolders = React.useCallback(() => {
    Promise.all([listFolders(), listAllPhotos()])
      .then(([folderList, photoList]) => {
        setFolders(folderList)
        setPhotos(photoList)
        photosRef.current = photoList
        setLibraryUp(true)
      })
      .catch(() => {
        setFolders([])
        setPhotos([])
        setLibraryUp(false)
      })
  }, [])
  React.useEffect(refreshFolders, [refreshFolders])
  // Pick up changes made in another tab or on another device.
  React.useEffect(() => {
    window.addEventListener("focus", refreshFolders)
    return () => window.removeEventListener("focus", refreshFolders)
  }, [refreshFolders])

  /** Show the new order at once, then save it. */
  const reorder = (ids: number[]) => {
    setFolders((list) =>
      list
        ? ids
            .map((id) => list.find((folder) => folder.id === id))
            .filter((folder): folder is Folder => folder !== undefined)
        : list
    )
    reorderFolders(ids)
      .then(setFolders)
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : String(error))
        refreshFolders()
      })
  }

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

  React.useEffect(() => {
    itemsRef.current = items
  }, [items])

  const selected = items.find((item) => item.id === selectedId) ?? null
  const selectedFile = selected?.file ?? null

  /**
   * Add photos to the batch, one at a time so memory stays flat. A picture
   * this app already edited is refused: it carries Photo Editor's mark, or
   * it is already saved in the library, or it is already in the batch.
   */
  const add = React.useCallback(async (files: File[]) => {
    if (files.length === 0) return
    setOpening((count) => count + files.length)
    // Opening several takes a moment: say so until they are all open.
    const progress =
      files.length > 1
        ? toast.loading(`Opening ${files.length} photos…`, {
            duration: Infinity,
          })
        : null
    let failed = 0
    let ours = 0
    const added = new Set<string>()
    for (const file of files) {
      try {
        if (readStamp(new Uint8Array(await file.arrayBuffer()))) {
          ours++
          continue
        }
        const item = await createItem(file)
        const hash = item.sourceHash
        if (
          hash &&
          (isSaved(photosRef.current, hash) ||
            added.has(hash) ||
            itemsRef.current.some((open) => open.sourceHash === hash))
        ) {
          URL.revokeObjectURL(item.thumb)
          ours++
          continue
        }
        if (hash) added.add(hash)
        setItems((list) => [...list, item])
        setSelectedId((id) => id ?? item.id)
      } catch {
        failed++
      } finally {
        setOpening((count) => count - 1)
      }
    }
    if (progress !== null) toast.dismiss(progress)
    if (ours > 0) {
      toast.error(
        ours === 1
          ? "That picture was already edited here (or is already open), so it can't be edited again."
          : `${ours} pictures were already edited here (or are already open), so they can't be edited again.`
      )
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

  /**
   * Leave the editor for the home screen, closing the open photos. A toast
   * offers them back for a few seconds; after that their previews are freed.
   */
  const back = () => {
    const closed = items
    const closedId = selectedId
    let undone = false
    setItems([])
    setSelectedId(null)
    toast(
      closed.length === 1
        ? "Closed the photo"
        : `Closed ${closed.length} photos`,
      {
        action: {
          label: "Undo",
          onClick: () => {
            undone = true
            setItems((list) => [...closed, ...list])
            setSelectedId(closedId)
          },
        },
        onAutoClose: () => {
          if (!undone)
            for (const item of closed) URL.revokeObjectURL(item.thumb)
        },
      }
    )
  }

  const saveAll = async () => {
    if (savingAll !== null) return
    setSavingAll(0)
    try {
      await download(
        await exportAll(items, formatFor(quality), setSavingAll),
        "PhotoEditor.zip"
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSavingAll(null)
    }
  }

  /**
   * Save the selected photo, or every photo, into `folder` or (null) the
   * Images queue. Only pictures with a look applied are saved, each once:
   * ones already saved, here or anywhere in the library, are skipped.
   */
  const storeInto = async (folder: Folder | null, all: boolean) => {
    const chosen = all ? items : items.filter((item) => item.id === selectedId)
    if (storing !== null || chosen.length === 0) return
    const plain = chosen.filter((item) => !item.enabled).length
    const list = chosen.filter(
      (item) => item.enabled && !isSaved(photosRef.current, item.sourceHash)
    )
    let duplicates = chosen.length - plain - list.length
    let saved = 0
    const format = formatFor(quality)
    const where = folder?.name ?? "Images"
    setStoring(0)
    try {
      await renderEach(list, format, async (item, data, index) => {
        try {
          await storePhoto(
            folder?.id ?? null,
            data,
            exportName(item, format),
            true,
            item.file
          )
          saved++
        } catch (error) {
          if (!(error instanceof DuplicateError)) throw error
          duplicates++
        }
        setStoring(index + 1)
      })
      if (saved > 0)
        toast.success(
          saved === 1
            ? `Saved to ${where}`
            : `Saved ${saved} photos to ${where}`
        )
      if (duplicates > 0)
        toast.error(
          duplicates === 1
            ? "Already saved: a picture is saved only once."
            : `${duplicates} were already saved: a picture is saved only once.`
        )
      if (plain > 0)
        toast.error(
          plain === 1
            ? "Not saved: turn on Night glow first. Only edited pictures are kept."
            : `${plain} not saved: turn on Night glow first. Only edited pictures are kept.`
        )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setStoring(null)
      refreshFolders()
    }
  }

  /** The editor's Save: into a folder, the queue (null), or a new folder. */
  const store = (target: Folder | null | "new", all: boolean) => {
    if (target !== "new") return void storeInto(target, all)
    setPrompt({
      title: "New folder",
      initial: "",
      placeholder: "e.g. Friday post",
      confirm: all ? "Create and save all" : "Create and save",
      onConfirm: async (name) => {
        try {
          const created = await createFolder(name)
          void storeInto(created, all)
        } catch (error) {
          toast.error(error instanceof Error ? error.message : String(error))
        }
      },
    })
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
      // On the Video tab, files go into the video (its own drop handles them).
      if (modeRef.current === "video") return
      void add([...(event.dataTransfer?.files ?? [])])
    }
    const paste = (event: ClipboardEvent) => {
      if (modeRef.current === "video") return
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

  /**
   * The button photos were last picked from, so the editor can grow out of
   * it when they open. Forgotten after a minute, as a picker left open or
   * cancelled should not animate a later, unrelated open.
   */
  const launchFrom = React.useRef<{ rect: DOMRect; at: number } | null>(null)
  const launch = React.useCallback((node: HTMLDivElement | null) => {
    const from = launchFrom.current
    launchFrom.current = null
    if (!node || !from || Date.now() - from.at > 60_000) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const end = node.getBoundingClientRect()
    const r = from.rect
    const inset = `inset(${r.top - end.top}px ${end.right - r.right}px ${
      end.bottom - r.bottom
    }px ${r.left - end.left}px round 12px)`
    node.animate(
      [
        { clipPath: inset, opacity: 0.4 },
        { clipPath: "inset(0px 0px 0px 0px round 0px)", opacity: 1 },
      ],
      { duration: 420, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" }
    )
  }, [])

  // Top right is also where the editing pill sits; there the photo joins it.
  // While a picture is being edited the profile photo is hidden: the
  // editor's bar and strip own the screen's edges.
  const editing = Boolean(selected)

  const showVideo = mode === "video" && !editing
  // Made the first time the Video tab is opened, then kept.
  const [videoOpened, setVideoOpened] = React.useState(mode === "video")
  if (mode === "video" && !videoOpened) setVideoOpened(true)

  const tabsAtBottom = user.settings.avatarPosition === "top-center"
  const modeTabs = (
    <div
      className={cn(
        "relative z-10 flex shrink-0 justify-center px-4",
        tabsAtBottom ? "pb-3" : "pt-3"
      )}
    >
      <div
        role="tablist"
        aria-label="Photos or video"
        className={cn(
          "flex h-10.5 items-center gap-1 rounded-xl p-1",
          chipClass
        )}
      >
        {(["photos", "video"] as const).map((each) => (
          <button
            key={each}
            type="button"
            role="tab"
            aria-selected={mode === each}
            onClick={() => setMode(each)}
            className={cn(
              "flex h-full min-w-20 items-center justify-center rounded-lg px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
              mode === each
                ? "bg-foreground/15 text-foreground shadow-sm ring-1 ring-foreground/10"
                : "text-muted-foreground hover:text-foreground"
            )}
            data-testid={`tab-${each}`}
          >
            {each === "photos" ? "Photos" : "Video"}
          </button>
        ))}
      </div>
    </div>
  )
  const profileButton = (
    <button
      type="button"
      onClick={() => setSettingsOpen(true)}
      className={cn(
        "block rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring",
        "border bg-background/60 p-1 backdrop-blur-[10px] backdrop-grayscale"
      )}
      aria-label="Settings"
      title={`${user.displayName} · Settings`}
      data-testid="profile"
    >
      <Avatar user={user} className="size-8" />
    </button>
  )

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* Your profile photo, where you put it (Settings): opens Settings. */}
      {!editing && (
        <div
          className={cn("absolute z-20", SPOT[user.settings.avatarPosition])}
        >
          {profileButton}
        </div>
      )}
      <SettingsDialog
        user={user}
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        onUser={onUser}
        onSignOut={onSignOut}
        onLibraryChanged={() => void refreshFolders()}
        stats={
          folders && photos
            ? {
                folders: folders.filter((folder) => folder.mine).length,
                pictures: photos.filter((photo) => photo.ownerId === user.id)
                  .length,
              }
            : null
        }
      />

      {/* Photos or Video, while not editing a photo. Where the profile photo
          sits top centre, the tabs move to the bottom. */}
      {!editing && !tabsAtBottom && modeTabs}

      {/* The Video tab stays alive once opened, so its clips survive a trip
          to Photos; it is only hidden. */}
      {videoOpened && (
        <div
          className={cn("flex min-h-0 flex-1 flex-col", !showVideo && "hidden")}
        >
          <VideoStudio
            onPrompt={setPrompt}
            active={showVideo}
            avatarAtBottom={user.settings.avatarPosition.startsWith("bottom")}
          />
        </div>
      )}

      {showVideo ? null : selected ? (
        <div ref={launch} className="flex min-h-0 flex-1 flex-col">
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
            folders={libraryUp ? folders : null}
            storing={storing}
            saved={isSaved(photos, selected.sourceHash)}
            onStore={store}
            onBack={back}
          />
          <Filmstrip
            items={items}
            selectedId={selected.id}
            onSelect={setSelectedId}
            onRemove={remove}
            onAdd={pick}
          />
        </div>
      ) : (
        <Library
          userId={user.id}
          folders={folders}
          available={libraryUp}
          onChanged={refreshFolders}
          photos={photos}
          onPrompt={setPrompt}
          onReorder={reorder}
          avatarEdge={
            user.settings.avatarPosition.startsWith("top") ? "top" : "bottom"
          }
          onPick={(from) => {
            launchFrom.current = {
              rect: from.getBoundingClientRect(),
              at: Date.now(),
            }
            pick()
          }}
          onEdit={(files) => void add(files)}
          opening={opening > 0}
        />
      )}

      {!editing && tabsAtBottom && modeTabs}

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
      <PromptDialog prompt={prompt} onClose={() => setPrompt(null)} />
    </div>
  )
}

export default App
