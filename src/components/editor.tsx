import * as React from "react"
import {
  DownloadIcon,
  FolderDownIcon,
  CheckIcon,
  ChevronDownIcon,
  FolderPlusIcon,
  ImagesIcon,
  LayersIcon,
  MoonStarIcon,
  SunIcon,
  SaveIcon,
} from "lucide-react"
import { toast } from "sonner"

import { CropOverlay } from "@/components/crop-overlay"
import {
  ActionBar,
  ActionButton,
  ActionDivider,
  ActionSpacer,
  ActionText,
  barSliderClass,
} from "@/components/ui/action-bar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Slider } from "@/components/ui/slider"
import { fitRatio, toPixels, type Size } from "@/lib/crop"
import { formatBytes, formatFor, MAX_QUALITY, MIN_QUALITY } from "@/lib/format"
import { download } from "@/lib/image"
import { exportName, RATIOS, type Item } from "@/lib/items"
import { FOLDER_COLORS, type Folder } from "@/lib/library"
import { Renderer } from "@/lib/renderer"
import { cn } from "@/lib/utils"
import { addStamp } from "../../shared/marker.ts"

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
  /** Progress of a running save, or null when idle. */
  storing: number | null
  /** True when this picture is already saved: a picture is saved once. */
  saved: boolean
  /**
   * Save this photo, or every photo when `all` is true, into a folder, into
   * the Images queue (null), or into a new folder ("new").
   */
  onStore: (target: Folder | null | "new", all: boolean) => void
}

/** Height kept free under the photo for its details chip, in pixels. */
const DETAILS_ROOM = 28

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
  saved,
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
            parseFloat(style.paddingBottom) -
            // Room under the photo for its details chip.
            DETAILS_ROOM,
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
      // With a look applied it is ours: stamped, so never edited here twice.
      const rendered = await renderer.exportImage(look, enabled, pixels, format)
      const blob = enabled ? await addStamp(rendered, look) : rendered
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
          {/* About the picture that will be saved: just under its bottom
              right corner, clear of the crop handle there. */}
          <div
            className="pointer-events-none absolute top-full right-0 mt-2 flex items-center gap-1.5 rounded-md border border-input bg-input/30 px-2 py-1 text-[11px] leading-none whitespace-nowrap text-muted-foreground tabular-nums backdrop-blur-[10px] backdrop-grayscale"
            data-testid="photo-details"
          >
            <span data-testid="crop-size">
              {pixels.w} × {pixels.h}
            </span>
            <span aria-hidden>·</span>
            <span>
              {format.label}
              {format.label === "PNG" ? " lossless" : ""}
            </span>
            {estimate !== null && (
              <>
                <span aria-hidden>·</span>
                <span>≈{formatBytes(estimate)}</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* The controls: one glass action bar floating over the bottom, like
          every bar in the app. Groups: crop shape | the look | quality |
          size, save and download. */}
      <div className="px-3 pt-1 pb-2">
        <ActionBar
          label="Edit this photo"
          wordsAt="late"
          className="mx-auto max-w-6xl"
        >
          <div
            role="radiogroup"
            aria-label="Crop shape"
            className="flex shrink-0 items-center gap-0.5"
          >
            {RATIOS.map((entry) => (
              <ActionButton
                key={entry.key}
                role="radio"
                aria-checked={item.ratioKey === entry.key}
                pressed={item.ratioKey === entry.key}
                icon={null}
                label={entry.label}
                wordOnly
                onClick={() => chooseRatio(entry.key)}
              />
            ))}
          </div>
          <ActionDivider />
          <ActionButton
            icon={
              // The icon answers the click: a moon while the glow is on, a
              // sun (the photo as it was) while it is off, spinning in.
              <span
                key={enabled ? "on" : "off"}
                className="flex animate-in duration-300 zoom-in-50 spin-in-90 motion-reduce:animate-none"
              >
                {enabled ? <MoonStarIcon /> : <SunIcon />}
              </span>
            }
            label="Night glow"
            title={
              enabled
                ? "Night glow is on. Tap to see the photo as it was."
                : "Night glow is off. Tap to turn it on."
            }
            pressed={enabled}
            onClick={() => onPatch({ enabled: !enabled }, applyAll)}
          />
          {many && (
            <ActionButton
              icon={<LayersIcon />}
              label="Apply to all"
              pressed={applyAll}
              onClick={() => onApplyAll(!applyAll)}
            />
          )}
          <ActionDivider />
          <div className="flex shrink-0 items-center gap-2 pl-1">
            <ActionText>Quality</ActionText>
            <Slider
              id="quality"
              className={cn("w-24", barSliderClass)}
              min={MIN_QUALITY}
              max={MAX_QUALITY}
              step={1}
              value={[quality]}
              onValueChange={([value]) => onQuality(value)}
              aria-label="Quality"
            />
            <ActionText className="w-9 text-right" data-testid="quality">
              {quality}%
            </ActionText>
          </div>
          <ActionSpacer />
          <ActionDivider />
          {folders !== null && (
            <div className="flex shrink-0 items-center" data-testid="save">
              <ActionButton
                primary
                className="rounded-r-none"
                icon={saved ? <CheckIcon /> : <SaveIcon />}
                label={
                  storing !== null
                    ? `Saving ${storing}${many ? ` of ${count}` : ""}…`
                    : saved
                      ? "Saved"
                      : "Save"
                }
                title={
                  saved
                    ? "Already saved. A picture is saved only once."
                    : !enabled
                      ? "Turn on Night glow to save. Only edited pictures are kept."
                      : "Save to Images"
                }
                disabled={storing !== null || !bitmap || saved || !enabled}
                onClick={() => onStore(null, false)}
              />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <ActionButton
                    primary
                    iconOnly
                    className="rounded-l-none border-l border-l-primary-foreground/20 px-1"
                    icon={<ChevronDownIcon />}
                    label="Save to a folder"
                    disabled={
                      storing !== null ||
                      !bitmap ||
                      (!many && (saved || !enabled))
                    }
                  />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-56">
                  {(many ? [false, true] : [false]).map((all) => (
                    <React.Fragment key={String(all)}>
                      {all && <DropdownMenuSeparator />}
                      <DropdownMenuLabel>
                        {all ? `Save all ${count} to` : "Save this photo to"}
                      </DropdownMenuLabel>
                      {all && (
                        <DropdownMenuItem onSelect={() => onStore(null, true)}>
                          <ImagesIcon />
                          Images
                        </DropdownMenuItem>
                      )}
                      {folders.map((folder) => (
                        <DropdownMenuItem
                          key={folder.id}
                          disabled={!all && (saved || !enabled)}
                          onSelect={() => onStore(folder, all)}
                        >
                          <span
                            className="size-2.5 shrink-0 rounded-full"
                            style={{
                              background: FOLDER_COLORS[folder.color].front[1],
                            }}
                          />
                          <span className="truncate">{folder.name}</span>
                          <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                            {folder.count}
                          </span>
                        </DropdownMenuItem>
                      ))}
                      {folders.length > 0 && <DropdownMenuSeparator />}
                      <DropdownMenuItem
                        disabled={!all && (saved || !enabled)}
                        onSelect={() => onStore("new", all)}
                      >
                        <FolderPlusIcon />
                        New folder…
                      </DropdownMenuItem>
                    </React.Fragment>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
          <ActionButton
            primary
            className="ml-1"
            icon={<DownloadIcon />}
            label={exporting ? "Downloading…" : "Download"}
            title={`Download as ${format.label}`}
            disabled={exporting || !bitmap}
            onClick={save}
          />
          {many && (
            <ActionButton
              icon={<FolderDownIcon />}
              label={
                savingAll === null
                  ? `Download all (${count})`
                  : `Downloading ${savingAll} of ${count}…`
              }
              disabled={savingAll !== null}
              onClick={onSaveAll}
            />
          )}
        </ActionBar>
      </div>
    </div>
  )
}
