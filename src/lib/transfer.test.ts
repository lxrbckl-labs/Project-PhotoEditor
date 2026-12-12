import { describe, expect, it } from "vitest"

import type { Folder, Photo } from "./library"
import { exportEntries, MANIFEST, planImport } from "./transfer"
import { crc32, unzip, zip, type ZipEntry } from "./zip"

const folder = (id: number, name: string, mine = true): Folder => ({
  id,
  name,
  color: "olive",
  mine,
  owner: { id: mine ? 1 : 2, username: "x", displayName: "X", avatar: null },
  members: [],
  createdAt: 0,
  count: 0,
  cover: null,
  previews: [],
})

const photo = (
  id: number,
  name: string,
  folderId: number | null,
  ownerId = 1
): Photo => ({
  id,
  ownerId,
  folderId,
  name,
  type: "image/png",
  bytes: 3,
  edited: true,
  createdAt: 100 - id,
  hash: `h${id}`,
  sourceHash: `s${id}`.padEnd(64, "0"),
})

const text = async (entry: ZipEntry) => await entry.data.text()

describe("zip and unzip", () => {
  it("round-trips names and bytes", async () => {
    const entries = [
      { name: "manifest.json", data: new Blob(["{}"]) },
      { name: "Folders/Trip/ä.png", data: new Blob(["pixels"]) },
    ]
    const back = await unzip(await zip(entries))
    expect(back.map((entry) => entry.name)).toEqual(entries.map((e) => e.name))
    expect(await text(back[1])).toBe("pixels")
  })

  it("reads a deflated entry and skips macOS extras", async () => {
    // Build a zip like Finder's: deflated data, plus __MACOSX junk.
    const plain = new TextEncoder().encode("hello hello hello hello")
    const packed = new Uint8Array(
      await new Response(
        new Blob([plain])
          .stream()
          .pipeThrough(new CompressionStream("deflate-raw"))
      ).arrayBuffer()
    )
    const stored = await zip([
      { name: "a.png", data: new Blob([packed]) },
      { name: "__MACOSX/._a.png", data: new Blob(["junk"]) },
    ])
    const bytes = new Uint8Array(await stored.arrayBuffer())
    const view = new DataView(bytes.buffer)
    // Mark the first entry deflated with the plain data's checksum and size,
    // in both its local and its central header.
    const central = bytes.length - 22 - (46 + 5) - (46 + 16)
    for (const [at, method, crc, size] of [
      [0, 8, 14, 22],
      [central, 10, 16, 24],
    ]) {
      view.setUint16(at + method, 8, true)
      view.setUint32(at + crc, crc32(plain), true)
      view.setUint32(at + size, plain.length, true)
    }
    const back = await unzip(new Blob([bytes]))
    expect(back.map((entry) => entry.name)).toEqual(["a.png"])
    expect(await text(back[0])).toBe("hello hello hello hello")
  })

  it("refuses a damaged zip", async () => {
    const bytes = new Uint8Array(
      await (await zip([{ name: "a", data: new Blob(["abc"]) }])).arrayBuffer()
    )
    bytes[30 + 1] ^= 0xff // flip a byte of the data
    await expect(unzip(new Blob([bytes]))).rejects.toThrow(/damaged/)
    await expect(unzip(new Blob(["not a zip"]))).rejects.toThrow(/damaged/)
  })
})

describe("export, then plan the import", () => {
  const folders = [folder(1, "Trip"), folder(2, "Theirs", false)]
  const photos = [
    photo(1, "a.png", 1),
    photo(2, "a.png", 1),
    photo(3, "b.png", null),
    photo(4, "c.png", 2), // mine, in someone else's album
    photo(5, "d.png", 1, 9), // someone else's
  ]

  it("exports your folders and your pictures only", async () => {
    const { entries, manifest } = await exportEntries(
      folders,
      photos,
      1,
      async (each) => new Blob([each.name])
    )
    expect(entries[0].name).toBe(MANIFEST)
    expect(manifest.folders).toEqual([{ name: "Trip", color: "olive" }])
    // Oldest first; same names numbered; a shared album's picture to Images.
    expect(manifest.photos.map((each) => [each.file, each.folder])).toEqual([
      ["Images/c.png", null],
      ["Images/b.png", null],
      ["Folders/Trip/a.png", "Trip"],
      ["Folders/Trip/a-2.png", "Trip"],
    ])
  })

  it("fills a folder you already have instead of making a second", async () => {
    const { entries } = await exportEntries(
      folders,
      photos,
      1,
      async (each) => new Blob([each.name])
    )
    const back = await unzip(await zip(entries))
    // Same folder name, other case: reused. A new one: made.
    const plan = await planImport(back, [folder(7, " trip ")])
    expect(plan.reuse).toEqual(["Trip"])
    expect(plan.create).toEqual([])
    expect(plan.items).toHaveLength(4)
    expect(plan.items[2]).toMatchObject({
      name: "a.png",
      folder: "Trip",
      sourceHash: photos[1].sourceHash, // photo 2 is the older "a.png"
    })
    const fresh = await planImport(back, [])
    expect(fresh.create).toEqual([{ name: "Trip", color: "olive" }])
  })

  it("files a zip without a manifest by its paths", async () => {
    const plan = await planImport(
      [
        { name: "Folders/Beach/x.jpg", data: new Blob(["x"]) },
        { name: "Folders/Beach/y.PNG", data: new Blob(["y"]) },
        { name: "Images/z.jpg", data: new Blob(["z"]) },
        { name: "notes.txt", data: new Blob(["n"]) },
      ],
      [folder(1, "BEACH")]
    )
    expect(plan.reuse).toEqual(["Beach"])
    expect(plan.items.map((item) => [item.name, item.folder])).toEqual([
      ["x.jpg", "Beach"],
      ["y.PNG", "Beach"],
      ["z.jpg", null],
    ])
  })

  it("leaves out pictures not edited here, and a folder only they fill", async () => {
    const plan = await planImport(
      [
        { name: "Folders/Plain/p.jpg", data: new Blob(["plain"]) },
        { name: "Folders/Ours/o.jpg", data: new Blob(["ours"]) },
      ],
      [],
      async (data) => (await data.text()) === "ours"
    )
    expect(plan.create).toEqual([{ name: "Ours", color: undefined }])
    expect(plan.items.map((item) => item.name)).toEqual(["o.jpg"])
    expect(plan.foreign).toBe(1)
  })
})
