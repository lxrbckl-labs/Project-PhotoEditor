import * as React from "react"
import {
  ArrowLeftIcon,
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
import {
  fitRatio,
  nextScale,
  scaledSize,
  scaleLabel,
  toPixels,
  type Size,
} from "@/lib/crop"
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
  /** Leave the editor for the home screen. */
  onBack: () => void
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
  saved,
  onStore,
  onBack,
}: EditorProps) {
  const image = item.size
  const stageRef = React.useRef<HTMLDivElement>(null)
  const canvasRef = React.useRef<HTMLCanvasElement>(null)
  const rendererRef = React.useRef<Renderer | null>(null)
  const [box, setBox] = React.useState<Size | null>(null)
  const [exporting, setExporting] = React.useState(false)

  const { look, enabled, crop, scale } = item
  const ratio =
    RATIOS.find((entry) => entry.key === item.ratioKey)?.ratio ?? null
  const pixels = React.useMemo(() => toPixels(crop, image), [crop, image])
  /** The size the picture is saved at: the crop, shrunk by Size. */
  const output = scaledSize(pixels, scale)
  const format = formatFor(quality)
  /** Size of the last background encode, with what it was encoded from. */
  const [encoded, setEncoded] = React.useState<{
    look: typeof look
    enabled: boolean
    pixels: typeof pixels
    scale: number
    quality: number
    size: number
  } | null>(null)
  const estimate =
    encoded &&
    encoded.look === look &&
    encoded.enabled === enabled &&
    encoded.pixels === pixels &&
    encoded.scale === scale &&
    encoded.quality === quality
      ? encoded.size
      : null
  const many = count > 1

  // Where the lit tab sits: measured from the chosen shape's button.
  const tabRefs = React.useRef<Record<string, HTMLButtonElement | null>>({})
  const [tabStyle, setTabStyle] = React.useState<React.CSSProperties>({
    width: 0,
  })
  const placed = React.useRef(false)
  React.useLayoutEffect(() => {
    const tab = tabRefs.current[item.ratioKey]
    if (!tab) return
    const place = () => {
      setTabStyle({
        width: tab.offsetWidth,
        transform: `translateX(${tab.offsetLeft}px)`,
        // Appear in place at first; slide only between shapes after that.
        transition: placed.current ? undefined : "none",
      })
      placed.current = true
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(tab)
    return () => observer.disconnect()
  }, [item.ratioKey])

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
    // The preview always shows the whole photo, with the crop over it.
    renderer.prepare(pixels, 1)
    renderer.render(look, enabled)
  }, [bitmap, image, box, look, enabled, pixels])

  // Encode the picture in the background to show how big the download will
  // be. Waits for the sliders and crop to settle first.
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
          renderer.prepare(pixels, scale),
          formatFor(quality)
        )
        renderer.prepare(pixels, 1)
        renderer.render(look, enabled)
        if (!cancelled) {
          setEncoded({ look, enabled, pixels, scale, quality, size: blob.size })
        }
      } catch {
        // Only an estimate. Saving reports its own errors.
      }
    }, 500)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [bitmap, look, enabled, pixels, scale, quality])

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
      const rendered = await renderer.exportImage(
        look,
        enabled,
        renderer.prepare(pixels, scale),
        format
      )
      renderer.prepare(pixels, 1)
      renderer.render(look, enabled)
      const blob = enabled ? await addStamp(rendered, look) : rendered
      await download(blob, exportName(item, format))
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

      {/* The controls: one glass action bar floating over the bottom, like
          every bar in the app. Groups: crop shape | the look | quality |
          size, save and download. */}
      <div className="px-3 pt-1 pb-2">
        <ActionBar
          label="Edit this photo"
          wordsAt="late"
          className="mx-auto max-w-6xl"
        >
          <ActionButton
            iconOnly
            icon={<ArrowLeftIcon />}
            label="Back"
            title="Back to your folders"
            onClick={onBack}
          />
          <ActionDivider />
          {/* The crop shapes as one set of tabs, a lit tab sliding to the
              chosen one, with the size the crop comes out at as the set's
              last cell. */}
          <div className="flex h-8 shrink-0 items-center overflow-hidden rounded-lg bg-input/40">
            <div
              role="radiogroup"
              aria-label="Crop shape"
              className="relative flex h-full items-center"
            >
              <span
                aria-hidden
                className="absolute inset-y-0 left-0 rounded-md bg-foreground/15 shadow-sm ring-1 ring-foreground/10 transition-[transform,width] duration-300 ease-out motion-reduce:transition-none"
                style={tabStyle}
              />
              {RATIOS.map((entry) => (
                <button
                  key={entry.key}
                  ref={(node) => {
                    tabRefs.current[entry.key] = node
                  }}
                  type="button"
                  role="radio"
                  aria-checked={item.ratioKey === entry.key}
                  onClick={() => chooseRatio(entry.key)}
                  className={cn(
                    "relative z-10 flex h-full min-w-9 items-center justify-center rounded-md px-2 text-[13px] leading-none font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    item.ratioKey === entry.key
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {entry.label}
                </button>
              ))}
            </div>
            <span aria-hidden className="w-px self-stretch bg-input" />
            <ActionText
              className="min-w-24 text-center"
              data-testid="crop-size"
              title="The size the picture is saved at"
            >
              {output.w} × {output.h}
            </ActionText>
          </div>
          <ActionDivider />
          {/* The size the picture is saved at: each tap steps to the next.
              Below full size the saved image has fewer pixels, and the glow
              is laid on after the shrink. */}
          <ActionButton
            wordOnly
            icon={null}
            label={scaleLabel(scale)}
            title={`Saved at ${scaleLabel(scale)} size. Tap for ${scaleLabel(nextScale(scale))}.`}
            aria-label={`Saved size: ${scaleLabel(scale)}`}
            pressed={scale < 1}
            onClick={() => onPatch({ scale: nextScale(scale) }, applyAll)}
            className="min-w-11 text-[13px] tabular-nums"
            data-testid="scale"
          />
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
          <div className="flex shrink-0 items-center gap-1">
            <ActionText>Quality</ActionText>
            <Slider
              id="quality"
              className={cn("w-28", barSliderClass)}
              min={MIN_QUALITY}
              max={MAX_QUALITY}
              step={1}
              value={[quality]}
              onValueChange={([value]) => onQuality(value)}
              aria-label="Quality"
            />
            <ActionText className="w-14 text-right" data-testid="quality">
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
                        New Folder
                      </DropdownMenuItem>
                    </React.Fragment>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
          {/* Download, with about how big the file will be beside it once it
              is known. Only the button downloads: the size is just a label. */}
          <div className="flex shrink-0 items-center">
            <ActionButton
              primary
              icon={<DownloadIcon />}
              label={exporting ? "Downloading…" : "Download"}
              title={`Download as ${format.label}, ${output.w} × ${output.h}`}
              disabled={exporting || !bitmap}
              onClick={save}
              className={cn(estimate !== null && "@md:rounded-r-none")}
            />
            {estimate !== null && (
              <span
                className="hidden h-8 shrink-0 cursor-default items-center rounded-r-lg border-l border-primary-foreground/25 bg-primary px-2 text-xs text-primary-foreground/70 tabular-nums select-none @md:flex"
                data-testid="photo-details"
              >
                {formatBytes(estimate)}
              </span>
            )}
          </div>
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
