import * as React from "react"
import { DownloadIcon, ImagePlusIcon, ShuffleIcon } from "lucide-react"
import { toast } from "sonner"

import { CropOverlay } from "@/components/crop-overlay"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { fitRatio, toPixels, type Rect, type Size } from "@/lib/crop"
import { download } from "@/lib/image"
import { randomLook, type Look } from "@/lib/look"
import { Renderer } from "@/lib/renderer"

export type Photo = { id: number; name: string; bitmap: ImageBitmap }

const RATIOS: { key: string; label: string; ratio: number | null }[] = [
  { key: "free", label: "Free", ratio: null },
  { key: "1:1", label: "1:1", ratio: 1 },
  { key: "4:5", label: "4:5", ratio: 4 / 5 },
  { key: "16:9", label: "16:9", ratio: 16 / 9 },
]

type EditorProps = {
  photo: Photo
  /** Open the file chooser to start over with another photo. */
  onPick: () => void
}

/** Largest size at which the photo fits the space, keeping its shape. */
function contain(image: Size, space: Size): Size {
  const scale = Math.min(space.w / image.w, space.h / image.h)
  return {
    w: Math.max(1, Math.floor(image.w * scale)),
    h: Math.max(1, Math.floor(image.h * scale)),
  }
}

export function Editor({ photo, onPick }: EditorProps) {
  const image = React.useMemo<Size>(
    () => ({ w: photo.bitmap.width, h: photo.bitmap.height }),
    [photo]
  )
  const stageRef = React.useRef<HTMLDivElement>(null)
  const canvasRef = React.useRef<HTMLCanvasElement>(null)
  const rendererRef = React.useRef<Renderer | null>(null)

  const [look, setLook] = React.useState<Look>(() => randomLook())
  const [enabled, setEnabled] = React.useState(true)
  const [ratioKey, setRatioKey] = React.useState("free")
  const [crop, setCrop] = React.useState<Rect>(() => fitRatio(image, null))
  const [box, setBox] = React.useState<Size | null>(null)
  const [exporting, setExporting] = React.useState(false)

  const ratio = RATIOS.find((item) => item.key === ratioKey)?.ratio ?? null
  const pixels = toPixels(crop, image)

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
    if (!canvas) return
    try {
      const renderer = new Renderer(canvas)
      renderer.setImage(photo.bitmap)
      rendererRef.current = renderer
      return () => {
        rendererRef.current = null
        renderer.dispose()
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }, [photo])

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
  }, [photo, image, box, look, enabled])

  const chooseRatio = (key: string) => {
    if (!key) return
    setRatioKey(key)
    const next = RATIOS.find((item) => item.key === key)?.ratio ?? null
    if (next !== null) setCrop(fitRatio(image, next))
  }

  const save = async () => {
    const renderer = rendererRef.current
    if (!renderer || exporting) return
    setExporting(true)
    try {
      const blob = await renderer.exportPng(look, enabled, pixels)
      const stem = photo.name.replace(/\.[^.]+$/, "") || "photo"
      download(blob, `${stem}-nightglow.png`)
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
          <CropOverlay
            image={image}
            crop={crop}
            ratio={ratio}
            onChange={setCrop}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-t bg-card px-4 py-3">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={ratioKey}
          onValueChange={chooseRatio}
          aria-label="Crop shape"
        >
          {RATIOS.map((item) => (
            <ToggleGroupItem key={item.key} value={item.key} className="px-3">
              {item.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>

        <div className="flex items-center gap-2">
          <Switch
            id="night-glow"
            checked={enabled}
            onCheckedChange={setEnabled}
          />
          <Label htmlFor="night-glow">Night glow</Label>
        </div>

        <Button
          variant="outline"
          size="sm"
          disabled={!enabled}
          onClick={() => setLook(randomLook())}
        >
          <ShuffleIcon />
          Shuffle
        </Button>

        <div className="ml-auto flex items-center gap-3">
          <span
            className="text-xs text-muted-foreground tabular-nums"
            data-testid="crop-size"
          >
            {pixels.w} × {pixels.h}
          </span>
          <Button variant="ghost" size="sm" onClick={onPick}>
            <ImagePlusIcon />
            New photo
          </Button>
          <Button size="sm" disabled={exporting} onClick={save}>
            <DownloadIcon />
            {exporting ? "Saving…" : "Download PNG"}
          </Button>
        </div>
      </div>
    </div>
  )
}
