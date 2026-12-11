import { describe, expect, it } from "vitest"

import { clampQuality, formatBytes, formatFor } from "./format"

describe("formatFor", () => {
  it("is a lossless PNG at 100", () => {
    expect(formatFor(100)).toEqual({
      type: "image/png",
      ext: "png",
      label: "PNG",
    })
  })

  it("is a JPEG at that quality below 100", () => {
    expect(formatFor(85)).toEqual({
      type: "image/jpeg",
      ext: "jpg",
      quality: 0.85,
      label: "JPG",
    })
  })

  it("clamps out of range settings", () => {
    expect(formatFor(3).quality).toBe(0.1)
    expect(formatFor(250).type).toBe("image/png")
  })
})

describe("clampQuality", () => {
  it("rounds and clamps", () => {
    expect(clampQuality(72.6)).toBe(73)
    expect(clampQuality(0)).toBe(10)
    expect(clampQuality(101)).toBe(100)
  })

  it("treats bad input as lossless", () => {
    expect(clampQuality(Number.NaN)).toBe(100)
  })
})

describe("formatBytes", () => {
  it("uses KB under a megabyte and MB above", () => {
    expect(formatBytes(860_160)).toBe("840 KB")
    expect(formatBytes(3_355_443)).toBe("3.2 MB")
    expect(formatBytes(10)).toBe("1 KB")
  })
})
