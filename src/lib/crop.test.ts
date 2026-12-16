import { describe, expect, it } from "vitest"

import {
  applyDrag,
  fitRatio,
  MIN_SCALE,
  MIN_SIDE,
  nextScale,
  scaledSize,
  scaleLabel,
  toPixels,
} from "./crop"

const image = { w: 4000, h: 3000 }

describe("fitRatio", () => {
  it("returns the whole image for a free crop", () => {
    expect(fitRatio(image, null)).toEqual({ x: 0, y: 0, w: 4000, h: 3000 })
  })

  it("centres a square in a landscape image", () => {
    expect(fitRatio(image, 1)).toEqual({ x: 500, y: 0, w: 3000, h: 3000 })
  })

  it("centres a wide shape in a portrait image", () => {
    const crop = fitRatio({ w: 900, h: 1600 }, 16 / 9)
    expect(crop.w).toBe(900)
    expect(crop.h).toBeCloseTo(506.25)
    expect(crop.y).toBeCloseTo((1600 - 506.25) / 2)
  })
})

describe("applyDrag, free", () => {
  const start = { x: 1000, y: 1000, w: 1000, h: 1000 }

  it("moves without leaving the image", () => {
    expect(applyDrag(start, "move", 5000, -5000, image, null)).toEqual({
      x: 3000,
      y: 0,
      w: 1000,
      h: 1000,
    })
  })

  it("resizes from a corner and keeps the opposite corner fixed", () => {
    expect(applyDrag(start, "nw", -200, 100, image, null)).toEqual({
      x: 800,
      y: 1100,
      w: 1200,
      h: 900,
    })
  })

  it("resizes one edge only", () => {
    expect(applyDrag(start, "e", 300, 999, image, null)).toEqual({
      x: 1000,
      y: 1000,
      w: 1300,
      h: 1000,
    })
  })

  it("stops at the image border", () => {
    const crop = applyDrag(start, "se", 9999, 9999, image, null)
    expect(crop).toEqual({ x: 1000, y: 1000, w: 3000, h: 2000 })
  })

  it("never collapses below the smallest side", () => {
    const crop = applyDrag(start, "se", -9999, -9999, image, null)
    expect(crop).toEqual({ x: 1000, y: 1000, w: MIN_SIDE, h: MIN_SIDE })
  })
})

describe("applyDrag, ratio locked", () => {
  const start = { x: 1000, y: 1000, w: 800, h: 1000 }
  const ratio = 4 / 5

  it("keeps the shape while resizing", () => {
    const crop = applyDrag(start, "se", 400, 0, image, ratio)
    expect(crop.w / crop.h).toBeCloseTo(ratio)
    expect(crop.w).toBeCloseTo(1200)
    expect(crop.x).toBe(1000)
    expect(crop.y).toBe(1000)
  })

  it("shrinks when dragged inward along one axis only", () => {
    const crop = applyDrag(start, "se", -400, 0, image, ratio)
    expect(crop.w).toBeCloseTo(400)
    expect(crop.h).toBeCloseTo(500)
  })

  it("keeps the far corner fixed when dragging the near one", () => {
    const crop = applyDrag(start, "nw", -200, -100, image, ratio)
    expect(crop.x + crop.w).toBeCloseTo(1800)
    expect(crop.y + crop.h).toBeCloseTo(2000)
    expect(crop.w / crop.h).toBeCloseTo(ratio)
  })

  it("fits inside the image at the limit", () => {
    const crop = applyDrag(start, "se", 9999, 9999, image, ratio)
    expect(crop.y + crop.h).toBeCloseTo(3000)
    expect(crop.x + crop.w).toBeLessThanOrEqual(4000)
    expect(crop.w / crop.h).toBeCloseTo(ratio)
  })

  it("ignores edge handles", () => {
    expect(applyDrag(start, "n", 50, 50, image, ratio)).toBe(start)
  })
})

describe("toPixels", () => {
  it("rounds to whole pixels inside the image", () => {
    expect(toPixels({ x: 0.4, y: 10.6, w: 3999.9, h: 2989.6 }, image)).toEqual({
      x: 0,
      y: 11,
      w: 4000,
      h: 2989,
    })
  })
})

describe("scaledSize", () => {
  it("keeps full size at 100%", () => {
    expect(scaledSize({ w: 1080, h: 1350 }, 1)).toEqual({ w: 1080, h: 1350 })
  })

  it("shrinks both sides, keeping the shape", () => {
    expect(scaledSize({ w: 1080, h: 1350 }, 0.8)).toEqual({ w: 864, h: 1080 })
    const small = scaledSize({ w: 1080, h: 1350 }, 0.9)
    expect(small.w / small.h).toBeCloseTo(1080 / 1350, 2)
  })

  it("never shrinks past the smallest size or grows past full size", () => {
    expect(scaledSize({ w: 100, h: 100 }, 0.1).w).toBe(100 * MIN_SCALE)
    expect(scaledSize({ w: 100, h: 100 }, 2).w).toBe(100)
  })
})

describe("nextScale", () => {
  it("steps 100%, 90%, 80% and back to 100%", () => {
    expect(nextScale(1)).toBe(0.9)
    expect(nextScale(0.9)).toBe(0.8)
    expect(nextScale(0.8)).toBe(1)
  })

  it("moves an odd size on to the next step down", () => {
    expect(nextScale(0.95)).toBe(0.9)
    expect(nextScale(0.6)).toBe(1)
  })
})

describe("scaleLabel", () => {
  it("writes each size as a ratio of picture to frame", () => {
    expect(scaleLabel(1)).toBe("1:1")
    expect(scaleLabel(0.9)).toBe("9:10")
    expect(scaleLabel(0.8)).toBe("4:5")
  })
})
