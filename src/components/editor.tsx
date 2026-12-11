import * as React from "react"
import {
  DownloadIcon,
  FolderDownIcon,
  FolderPlusIcon,
  FolderUpIcon,
  ShuffleIcon,
} from "lucide-react"
import { toast } from "sonner"

import { CropOverlay } from "@/components/crop-overlay"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { fitRatio, toPixels, type Size } from "@/lib/crop"
import { formatBytes, formatFor, MAX_QUALITY, MIN_QUALITY } from "@/lib/format"
import { download } from "@/lib/image"
import { exportName, RATIOS, type Item } from "@/lib/items"
import type { Folder } from "@/lib/library"
import { randomLook } from "@/lib/look"
import { Renderer } from "@/lib/renderer"

/** A change to one photo, either fixed or worked out from that photo. */
export type Patch = Partial<Item> | ((item: Item) => Partial<Item>)

type EditorProps = {
  item: Item
  /** The photo's pixels, or null while they are still being decoded. */
  bitmap: ImageBitmap | null
  /** How many photos are in the batch. */
  count: number
  /** When true, shape, glow and shuffle act on every photo. */
  applyAll: boolean
  onApplyAll: (value: boolean) => void
  /** Change this photo, or every photo when `all` is true. */
  onPatch: (patch: Patch, all: boolean) => void
  /** Quality slider in percent: 100 saves a lossless PNG, lower a JPEG. */
  quality: number
  onQuality: (value: number) => void
  /** Progress of a running "download all", or null when idle. */
  savingAll: number | null
  onSaveAll: () => void
  /** The library's folders, or null when there is no library here. */
  folders: Folder[] | null
  /** Progress of a running "save to folder", or null when idle. */
  storing: number | null
  /**
   * Save this photo, or every photo when `all` is true, into `folder`, or
   * into a new folder when it is null.
   */
  onStore: (folder: Folder | null, all: boolean) => void
}

/** Largest size at which the photo fits the space, keeping its shape. */
function contain(image: Size, space: Size): Size {
  const scale = Math.min(space.w / image.w, space.h / image.h)
  return {
    w: Math.max(1, Math.floor(image.w * scale)),
    h: Math.max(1, Math.floor(image.h * scale)),
  }
}

export function Editor({
  item,
  bitmap,
  count,
  applyAll,
  onApplyAll,
  onPatch,
  quality,
  onQuality,
  savingAll,
  onSaveAll,
  folders,
  storing,
  onStore,
}: EditorProps) {
  const image = item.size
  const stageRef = React.useRef<HTMLDivElement>(null)
  const canvasRef = React.useRef<HTMLCanvasElement>(null)
  const rendererRef = React.useRef<Renderer | null>(null)
  const [box, setBox] = React.useState<Size | null>(null)
  const [exporting, setExporting] = React.useState(false)

  const { look, enabled, crop } = item
  const ratio =
    RATIOS.find((entry) => entry.key === item.ratioKey)?.ratio ?? null
  const pixels = React.useMemo(() => toPixels(crop, image), [crop, image])
  const format = formatFor(quality)
  /** Size of the last background encode, with what it was encoded from. */
  const [encoded, setEncoded] = React.useState<{
    look: typeof look
    enabled: boolean
    pixels: typeof pixels
    quality: number
    size: number
  } | null>(null)
  const estimate =
    encoded &&
    encoded.look === look &&
    encoded.enabled === enabled &&
    encoded.pixels === pixels &&
    encoded.quality === quality
      ? encoded.size
      : null
  const many = count > 1

  // Keep the displayed photo as large as the stage allows.
  React.useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const measure = () => {
      const style = getComputedStyle(stage)
      setBox(
        contain(image, {
          w:
            stage.clientWidth -
            parseFloat(style.paddingLeft) -
            parseFloat(style.paddingRight),
          h:
            stage.clientHeight -
            parseFloat(style.paddingTop) -
            parseFloat(style.paddingBottom),
        })
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [image])

  // One renderer per photo.
  React.useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !bitmap) return
    try {
      const renderer = new Renderer(canvas)
      renderer.setImage(bitmap)
      rendererRef.current = renderer
      return () => {
        rendererRef.current = null
        renderer.dispose()
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }, [bitmap])

  // Redraw whenever the look, the switch or the display size changes.
  React.useEffect(() => {
    const canvas = canvasRef.current
    const renderer = rendererRef.current
    if (!canvas || !renderer || !box) return
    const density = window.devicePixelRatio || 1
    const w = Math.min(image.w, Math.round(box.w * density))
    const h = Math.min(image.h, Math.round(box.h * density))
    if (canvas.width !== w) canvas.width = w
    if (canvas.height !== h) canvas.height = h
    renderer.render(look, enabled)
  }, [bitmap, image, box, look, enabled])

  // Encode the current crop in the background to show how big the file will
  // be. Waits for the slider and crop to settle first.
  React.useEffect(() => {
    if (!bitmap) return
    let cancelled = false
    const timer = setTimeout(async () => {
      const renderer = rendererRef.current
      if (!renderer || cancelled) return
      try {
        const blob = await renderer.exportImage(
          look,
          enabled,
          pixels,
          formatFor(quality)
        )
        renderer.render(look, enabled)
        if (!cancelled) {
          setEncoded({ look, enabled, pixels, quality, size: blob.size })
        }
      } catch {
        // Only an estimate. Saving reports its own errors.
      }
    }, 500)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [bitmap, look, enabled, pixels, quality])

  const chooseRatio = (key: string) => {
    if (!key) return
    const next = RATIOS.find((entry) => entry.key === key)?.ratio ?? null
    onPatch(
      (target) => ({
        ratioKey: key,
        crop: next === null ? target.crop : fitRatio(target.size, next),
      }),
      applyAll
    )
  }

  const save = async () => {
    const renderer = rendererRef.current
    if (!renderer || exporting) return
    setExporting(true)
    try {
      const blob = await renderer.exportImage(look, enabled, pixels, format)
      await download(blob, exportName(item, format))
      renderer.render(look, enabled)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={stageRef}
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4 sm:p-8"
      >
        <div
          className="relative shrink-0"
          style={box ? { width: box.w, height: box.h } : undefined}
        >
          <canvas
            ref={canvasRef}
            data-testid="preview"
            className="block size-full"
          />
          {bitmap ? (
            <CropOverlay
              image={image}
              crop={crop}
              ratio={ratio}
              onChange={(next) => onPatch({ crop: next }, false)}
            />
          ) : (
            <img
              src={item.thumb}
              alt=""
              className="absolute inset-0 size-full opacity-60 blur-sm"
            />
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-t bg-card px-4 py-3">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={item.ratioKey}
          onValueChange={chooseRatio}
          aria-label="Crop shape"
        >
          {RATIOS.map((entry) => (
            <ToggleGroupItem key={entry.key} value={entry.key} className="px-3">
              {entry.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>

        <div className="flex items-center gap-2">
          <Switch
            id="night-glow"
            checked={enabled}
            onCheckedChange={(value) => onPatch({ enabled: value }, applyAll)}
          />
          <Label htmlFor="night-glow">Night glow</Label>
        </div>

        <Button
          variant="outline"
          size="sm"
          disabled={!enabled}
          onClick={() => onPatch(() => ({ look: randomLook() }), applyAll)}
        >
          <ShuffleIcon />
          {many && applyAll ? "Shuffle all" : "Shuffle"}
        </Button>

        {many && (
          <div className="flex items-center gap-2">
            <Switch
              id="apply-all"
              checked={applyAll}
              onCheckedChange={onApplyAll}
            />
            <Label htmlFor="apply-all">Apply to all</Label>
          </div>
        )}

        <div className="flex items-center gap-3">
          <Label htmlFor="quality" className="shrink-0">
            Quality
          </Label>
          <Slider
            id="quality"
            className="w-28"
            min={MIN_QUALITY}
            max={MAX_QUALITY}
            step={1}
            value={[quality]}
            onValueChange={([value]) => onQuality(value)}
            aria-label="Quality"
          />
          <span
            className="w-36 text-xs text-muted-foreground tabular-nums"
            data-testid="quality"
          >
            {quality}% {format.label}
            {format.label === "PNG" ? " · lossless" : ""}
            {estimate === null ? "" : ` · ≈${formatBytes(estimate)}`}
          </span>
        </div>

        <div className="ml-auto flex items-center gap-3">
          <span
            className="text-xs text-muted-foreground tabular-nums"
            data-testid="crop-size"
          >
            {pixels.w} × {pixels.h}
          </span>
          {folders !== null && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={storing !== null || !bitmap}
                  data-testid="save-to-folder"
                >
                  <FolderUpIcon />
                  {storing === null
                    ? "Save to folder"
                    : `Saving ${storing}${many ? ` of ${count}` : ""}…`}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-56">
                {(many ? [false, true] : [false]).map((all) => (
                  <React.Fragment key={String(all)}>
                    {all && <DropdownMenuSeparator />}
                    <DropdownMenuLabel>
                      {all ? `All ${count} photos to` : "This photo to"}
                    </DropdownMenuLabel>
                    {folders.map((folder) => (
                      <DropdownMenuItem
                        key={folder.id}
                        onSelect={() => onStore(folder, all)}
                      >
                        <span className="truncate">{folder.name}</span>
                        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                          {folder.count}
                        </span>
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuItem onSelect={() => onStore(null, all)}>
                      <FolderPlusIcon />
                      New folder…
                    </DropdownMenuItem>
                  </React.Fragment>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button
            variant={many ? "outline" : "default"}
            size="sm"
            disabled={exporting || !bitmap}
            onClick={save}
          >
            <DownloadIcon />
            {exporting ? "Saving…" : `Download ${format.label}`}
          </Button>
          {many && (
            <Button size="sm" disabled={savingAll !== null} onClick={onSaveAll}>
              <FolderDownIcon />
              {savingAll === null
                ? `Download all (${count})`
                : `Saving ${savingAll} of ${count}…`}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
