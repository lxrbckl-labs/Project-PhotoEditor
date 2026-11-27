import { describe, expect, it } from "vitest"

import { crc32, uniqueNames, zip } from "./zip"

const bytes = (text: string) => new TextEncoder().encode(text)

describe("crc32", () => {
  it("matches the standard check value", () => {
    expect(crc32(bytes("123456789"))).toBe(0xcbf43926)
  })

  it("is zero for no data", () => {
    expect(crc32(new Uint8Array())).toBe(0)
  })
})

describe("uniqueNames", () => {
  it("leaves distinct names alone", () => {
    expect(uniqueNames(["a.png", "b.png"])).toEqual(["a.png", "b.png"])
  })

  it("numbers repeats before the extension", () => {
    expect(uniqueNames(["a.png", "a.png", "a.png"])).toEqual([
      "a.png",
      "a-2.png",
      "a-3.png",
    ])
  })

  it("does not collide with a name that already has a number", () => {
    expect(uniqueNames(["a-2.png", "a.png", "a.png"])).toEqual([
      "a-2.png",
      "a.png",
      "a-3.png",
    ])
  })
})

describe("zip", () => {
  it("writes entries that can be read back", async () => {
    const archive = await zip([
      { name: "one.txt", data: new Blob(["hello"]) },
      { name: "två.txt", data: new Blob(["second file"]) },
    ])
    const data = new Uint8Array(await archive.arrayBuffer())
    const view = new DataView(data.buffer)
    const decoder = new TextDecoder()

    // End record: two entries, and a pointer to the directory.
    const end = data.length - 22
    expect(view.getUint32(end, true)).toBe(0x06054b50)
    expect(view.getUint16(end + 10, true)).toBe(2)
    let at = view.getUint32(end + 16, true)

    const read = []
    for (let i = 0; i < 2; i++) {
      expect(view.getUint32(at, true)).toBe(0x02014b50)
      const checksum = view.getUint32(at + 16, true)
      const size = view.getUint32(at + 20, true)
      const nameLength = view.getUint16(at + 28, true)
      const local = view.getUint32(at + 42, true)
      const name = decoder.decode(data.subarray(at + 46, at + 46 + nameLength))

      expect(view.getUint32(local, true)).toBe(0x04034b50)
      const start = local + 30 + view.getUint16(local + 26, true)
      const content = data.subarray(start, start + size)
      expect(crc32(content)).toBe(checksum)
      read.push([name, decoder.decode(content)])
      at += 46 + nameLength
    }
    expect(read).toEqual([
      ["one.txt", "hello"],
      ["två.txt", "second file"],
    ])
  })
})
