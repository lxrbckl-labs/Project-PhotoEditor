import { describe, expect, it } from "vitest"

import { addStamp, readStamp } from "./marker.ts"

const bytes = (...values: number[]) => new Uint8Array(values)
const PNG = bytes(
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  0,
  0,
  0,
  13,
  0x49,
  0x48,
  0x44,
  0x52,
  0,
  0,
  0,
  1,
  0,
  0,
  0,
  1,
  8,
  2,
  0,
  0,
  0,
  0x90,
  0x77,
  0x53,
  0xde,
  0,
  0,
  0,
  0,
  0x49,
  0x45,
  0x4e,
  0x44,
  0xae,
  0x42,
  0x60,
  0x82
)
const JPEG = bytes(
  0xff,
  0xd8,
  0xff,
  0xdb,
  0,
  3,
  7,
  0xff,
  0xda,
  0,
  2,
  1,
  2,
  0xff,
  0xd9
)

const read = async (blob: Blob) =>
  readStamp(new Uint8Array(await blob.arrayBuffer()))

describe("Photo Editor's mark", () => {
  it("round-trips through a PNG, before IEND", async () => {
    const out = await addStamp(new Blob([PNG], { type: "image/png" }), {
      grain: 0.2,
    })
    expect(await read(out)).toMatchObject({ v: 1, look: { grain: 0.2 } })
    const data = new Uint8Array(await out.arrayBuffer())
    expect(String.fromCharCode(...data.subarray(-8, -4))).toBe("IEND")
    expect(out.type).toBe("image/png")
  })

  it("round-trips through a JPEG, right after SOI", async () => {
    const out = await addStamp(new Blob([JPEG], { type: "image/jpeg" }), {
      grain: 0.3,
    })
    const data = new Uint8Array(await out.arrayBuffer())
    expect([...data.subarray(0, 4)]).toEqual([0xff, 0xd8, 0xff, 0xfe])
    expect(await read(out)).toMatchObject({ v: 1, look: { grain: 0.3 } })
  })

  it("finds nothing in pictures from elsewhere", () => {
    expect(readStamp(PNG)).toBeNull()
    expect(readStamp(JPEG)).toBeNull()
    expect(readStamp(new TextEncoder().encode("PhotoEditor\0{}"))).toBeNull()
  })

  it("refuses formats it cannot stamp", async () => {
    await expect(addStamp(new Blob([bytes(1, 2, 3)]), {})).rejects.toThrow()
  })
})
