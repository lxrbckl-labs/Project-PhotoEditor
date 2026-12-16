import { describe, expect, it } from "vitest"

import type { Item } from "./items"
import { isFresh, SESSION_TTL_MS, toStored } from "./session"

describe("isFresh", () => {
  const now = 1_000_000_000_000

  it("keeps a session for a day", () => {
    expect(isFresh(now, now)).toBe(true)
    expect(isFresh(now - SESSION_TTL_MS + 1, now)).toBe(true)
  })

  it("drops a session a day old or more", () => {
    expect(isFresh(now - SESSION_TTL_MS, now)).toBe(false)
  })

  it("drops nonsense timestamps", () => {
    expect(isFresh(Number.NaN, now)).toBe(false)
    expect(isFresh(now + 60_000, now)).toBe(false)
  })
})

describe("toStored", () => {
  const item = (id: number): Item => ({
    id,
    name: `p${id}.jpg`,
    file: new Blob(["x"]),
    thumb: `blob:${id}`,
    size: { w: 10, h: 10 },
    look: {} as Item["look"],
    enabled: true,
    ratioKey: "1:1",
    crop: { x: 0, y: 0, w: 10, h: 10 },
    scale: 1,
  })

  it("keeps edits but not ids or thumbnails", () => {
    const stored = toStored([item(7), item(9)], 9, true, 5)
    expect(stored.savedAt).toBe(5)
    expect(stored.selected).toBe(1)
    expect(stored.applyAll).toBe(true)
    expect(stored.items[0]).not.toHaveProperty("id")
    expect(stored.items[0]).not.toHaveProperty("thumb")
    expect(stored.items[1].ratioKey).toBe("1:1")
  })

  it("selects the first photo when the selection is gone", () => {
    expect(toStored([item(1)], null, false).selected).toBe(0)
  })
})
