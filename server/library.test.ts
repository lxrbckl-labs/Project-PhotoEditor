import { mkdtempSync, rmSync } from "node:fs"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { addStamp } from "../shared/marker.ts"
import { handleApi } from "./api.ts"
import { cleanName, Library, MAX_NAME } from "./library.ts"

const bytes = (...values: number[]) => new Uint8Array(values)
/** A photo whose bytes follow from its name, so different names never clash. */
const photo = (name = "a.png") => ({
  name,
  type: "image/png",
  data: new TextEncoder().encode(`pixels of ${name}`),
  thumb: bytes(9),
  edited: true,
})
/** The smallest PNG the marker code accepts: signature and IEND. */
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
/** A picture carrying Photo Editor's mark, as the editor saves it. */
const stamped = (seed: string, type = "image/png") =>
  addStamp(new Blob([PNG], { type }), { seed })

/** Save a photo that is known to be new, and return it. */
function add(
  library: Library,
  folderId: number | null,
  newPhoto: ReturnType<typeof photo>
) {
  const result = library.addPhoto(folderId, newPhoto)
  if (!result.saved) throw new Error("unexpected duplicate")
  return result.photo
}

describe("cleanName", () => {
  it("trims, strips control characters and cuts to length", () => {
    expect(cleanName("  Trip \u0007 ")).toBe("Trip")
    expect(cleanName("x".repeat(500))).toHaveLength(MAX_NAME)
    expect(cleanName("   ")).toBeNull()
    expect(cleanName(4)).toBeNull()
  })
})

describe("Library", () => {
  let library: Library
  beforeEach(() => {
    library = new Library(":memory:")
  })
  afterEach(() => library.close())

  it("creates, renames and lists folders with counts and covers", () => {
    const trip = library.createFolder("Trip")
    library.createFolder("archive")
    expect(library.folders().map((f) => f.name)).toEqual(["Trip", "archive"])
    expect(trip).toMatchObject({ count: 0, cover: null })

    const first = add(library, trip.id, photo("one.png"))
    const second = add(library, trip.id, photo("two.png"))
    expect(library.folder(trip.id)).toMatchObject({
      count: 2,
      cover: second.id,
      previews: [second.id, first.id],
    })
    expect(library.photos(trip.id).map((p) => p.id)).toEqual([
      second.id,
      first.id,
    ])
    const third = add(library, trip.id, photo("three.png"))
    const fourth = add(library, trip.id, photo("four.png"))
    expect(library.folder(trip.id)?.previews).toEqual([
      fourth.id,
      third.id,
      second.id,
    ])
    expect(library.renameFolder(trip.id, "Japan")?.name).toBe("Japan")
  })

  it("keeps folders in the order they are dragged into", () => {
    const a = library.createFolder("b-first")
    const b = library.createFolder("a-second")
    const c = library.createFolder("third")
    expect(library.folders().map((f) => f.id)).toEqual([a.id, b.id, c.id])
    expect(library.reorderFolders([c.id, a.id, b.id])).toBe(true)
    expect(library.folders().map((f) => f.id)).toEqual([c.id, a.id, b.id])
    const d = library.createFolder("new")
    expect(library.folders().at(-1)?.id).toBe(d.id)
    // Refused: missing, repeated or unknown ids.
    expect(library.reorderFolders([c.id, a.id])).toBe(false)
    expect(library.reorderFolders([c.id, c.id, a.id, b.id])).toBe(false)
    expect(library.reorderFolders([c.id, a.id, b.id, 99])).toBe(false)
    expect(library.folders().map((f) => f.id)).toEqual([c.id, a.id, b.id, d.id])
  })

  it("orders folders made before ordering existed by creation", () => {
    const dir = mkdtempSync(join(tmpdir(), "photoeditor-"))
    try {
      const path = join(dir, "old.db")
      const old = new DatabaseSync(path)
      old.exec(`CREATE TABLE folders (id INTEGER PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL);
        INSERT INTO folders VALUES (1, 'z', 0), (2, 'a', 0);`)
      old.close()
      const migrated = new Library(path)
      expect(migrated.folders().map((f) => f.name)).toEqual(["z", "a"])
      migrated.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("gives new folders the palette in turn and lets them be recoloured", () => {
    const colors = ["a", "b", "c", "d", "e", "f"].map(
      (name) => library.createFolder(name).color
    )
    expect(colors).toEqual([
      "indigo",
      "periwinkle",
      "olive",
      "mint",
      "sand",
      "indigo",
    ])
    const first = library.folders()[0]
    expect(library.setFolderColor(first.id, "ember")?.color).toBe("ember")
  })

  it("stores the photo and its thumbnail", () => {
    const folder = library.createFolder("F")
    const saved = add(library, folder.id, photo())
    const data = photo().data
    expect(saved).toMatchObject({
      name: "a.png",
      bytes: data.byteLength,
      edited: true,
    })
    expect([...library.bytes(saved.id, "data")!]).toEqual([...data])
    expect([...library.bytes(saved.id, "thumb")!]).toEqual([9])
  })

  it("renames and moves photos", () => {
    const a = library.createFolder("A")
    const b = library.createFolder("B")
    const saved = add(library, a.id, photo())
    library.updatePhoto(saved.id, { name: "new.png", folderId: b.id })
    expect(library.photo(saved.id)).toMatchObject({
      name: "new.png",
      folderId: b.id,
    })
    expect(library.photos(a.id)).toEqual([])
    library.updatePhoto(saved.id, { folderId: null })
    expect(library.photo(saved.id)?.folderId).toBeNull()
  })

  it("keeps photos in no folder in the queue, newest first", () => {
    const folder = library.createFolder("F")
    const filed = add(library, folder.id, photo("filed.png"))
    const loose = add(library, null, photo("loose.png"))
    expect(loose.folderId).toBeNull()
    expect(library.photos().map((p) => p.id)).toEqual([loose.id, filed.id])
    expect(library.folder(folder.id)?.count).toBe(1)
  })

  it("deleting a folder puts its photos back in the queue", () => {
    const folder = library.createFolder("F")
    const saved = add(library, folder.id, photo())
    expect(library.deleteFolder(folder.id)).toBe(true)
    expect(library.photo(saved.id)?.folderId).toBeNull()
    expect(library.deleteFolder(folder.id)).toBe(false)
  })

  it("saves a picture only once, wherever it is", () => {
    const a = library.createFolder("A")
    const b = library.createFolder("B")
    const original = new TextEncoder().encode("the original")
    const first = library.addPhoto(a.id, {
      ...photo("edit-1.jpg"),
      source: original,
    })
    expect(first.saved).toBe(true)
    if (!first.saved) return
    // The same bytes again, in another folder or in none.
    const again = library.addPhoto(b.id, photo("edit-1.jpg"))
    expect(again).toEqual({ saved: false, existing: first.photo })
    // Another edit of the same original.
    expect(
      library.addPhoto(null, { ...photo("edit-2.jpg"), source: original }).saved
    ).toBe(false)
    // The original itself, uploaded as is.
    expect(
      library.addPhoto(null, { ...photo("x"), data: original }).saved
    ).toBe(false)
    // Once it is deleted, it can be saved again.
    library.deletePhoto(first.photo.id)
    expect(library.addPhoto(b.id, photo("edit-1.jpg")).saved).toBe(true)
  })

  it("upgrades a library from before the queue", () => {
    const dir = mkdtempSync(join(tmpdir(), "photoeditor-"))
    try {
      const path = join(dir, "old.db")
      const old = new DatabaseSync(path)
      old.exec(`
        CREATE TABLE folders (id INTEGER PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL);
        CREATE TABLE photos (
          id INTEGER PRIMARY KEY,
          folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
          name TEXT NOT NULL, type TEXT NOT NULL, bytes INTEGER NOT NULL,
          edited INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
          data BLOB NOT NULL, thumb BLOB NOT NULL);
        INSERT INTO folders VALUES (1, 'F', 0);
        INSERT INTO photos VALUES (5, 1, 'a.png', 'image/png', 3, 1, 0, x'010203', x'09');
      `)
      old.close()
      const upgraded = new Library(path)
      const [kept] = upgraded.photos()
      expect(kept).toMatchObject({ id: 5, folderId: 1, name: "a.png" })
      expect(kept.hash).toMatch(/^[0-9a-f]{64}$/)
      expect(kept.sourceHash).toBe(kept.hash)
      upgraded.deleteFolder(1)
      expect(upgraded.photo(5)?.folderId).toBeNull()
      upgraded.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("backs up to a readable copy", () => {
    const dir = mkdtempSync(join(tmpdir(), "photoeditor-"))
    try {
      add(library, library.createFolder("F").id, photo())
      const target = join(dir, "nested", "photoeditor.db")
      library.backupTo(target)
      library.backupTo(target)
      const copy = new DatabaseSync(target)
      expect(copy.prepare("SELECT COUNT(*) AS n FROM photos").get()).toEqual({
        n: 1,
      })
      copy.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("handleApi", () => {
  let library: Library
  let server: Server
  let base: string
  let changes: number

  beforeEach(async () => {
    library = new Library(":memory:")
    changes = 0
    server = createServer((req, res) => {
      void handleApi(library, req, res, () => changes++)
    })
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`
  })
  afterEach(async () => {
    await new Promise((done) => server.close(done))
    library.close()
  })

  const json = (method: string, body: unknown) => ({
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })

  it("runs the folder and photo life cycle", async () => {
    let response = await fetch(
      `${base}/folders`,
      json("POST", { name: " Trip " })
    )
    expect(response.status).toBe(201)
    const folder = (await response.json()) as { id: number; name: string }
    expect(folder.name).toBe("Trip")

    const form = new FormData()
    const picture = await stamped("life cycle")
    form.set("file", picture, "x.png")
    form.set("thumb", new Blob([bytes(7)], { type: "image/jpeg" }))
    form.set("name", "x-nightglow.png")
    form.set("edited", "true")
    response = await fetch(`${base}/folders/${folder.id}/photos`, {
      method: "POST",
      body: form,
    })
    expect(response.status).toBe(201)
    const saved = (await response.json()) as { id: number; edited: boolean }
    expect(saved.edited).toBe(true)

    response = await fetch(`${base}/photos/${saved.id}/file`)
    expect(response.headers.get("content-type")).toBe("image/png")
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([
      ...new Uint8Array(await picture.arrayBuffer()),
    ])

    response = await fetch(
      `${base}/folders/${folder.id}`,
      json("PATCH", { color: "olive" })
    )
    expect(((await response.json()) as { color: string }).color).toBe("olive")
    expect(
      (
        await fetch(
          `${base}/folders/${folder.id}`,
          json("PATCH", { color: "red" })
        )
      ).status
    ).toBe(400)

    response = await fetch(
      `${base}/photos/${saved.id}`,
      json("PATCH", { name: "renamed.png" })
    )
    expect(((await response.json()) as { name: string }).name).toBe(
      "renamed.png"
    )

    response = await fetch(`${base}/photos/${saved.id}`, { method: "DELETE" })
    expect(response.status).toBe(204)
    response = await fetch(`${base}/folders/${folder.id}`, { method: "DELETE" })
    expect(response.status).toBe(204)
    expect(await (await fetch(`${base}/folders`)).json()).toEqual([])
    expect(changes).toBe(6)
  })

  it("saves into the queue and refuses a duplicate with 409", async () => {
    const picture = await stamped("queue")
    const form = () => {
      const body = new FormData()
      body.set("file", picture, "q.png")
      body.set("thumb", new Blob([bytes(7)], { type: "image/jpeg" }))
      body.set("source", new Blob([bytes(8, 8, 8)]))
      return body
    }
    let response = await fetch(`${base}/photos`, {
      method: "POST",
      body: form(),
    })
    expect(response.status).toBe(201)
    const saved = (await response.json()) as { id: number; folderId: null }
    expect(saved.folderId).toBeNull()
    const folder = library.createFolder("F")
    response = await fetch(`${base}/photos?folderId=${folder.id}`, {
      method: "POST",
      body: form(),
    })
    expect(response.status).toBe(409)
    const refused = (await response.json()) as { photo: { id: number } }
    expect(refused.photo.id).toBe(saved.id)
    const all = (await (await fetch(`${base}/photos`)).json()) as unknown[]
    expect(all).toHaveLength(1)
    expect(
      (
        await fetch(`${base}/photos?folderId=99`, {
          method: "POST",
          body: form(),
        })
      ).status
    ).toBe(400)
    response = await fetch(
      `${base}/photos/${saved.id}`,
      json("PATCH", { folderId: folder.id })
    )
    expect(((await response.json()) as { folderId: number }).folderId).toBe(
      folder.id
    )
    response = await fetch(
      `${base}/photos/${saved.id}`,
      json("PATCH", { folderId: null })
    )
    expect(((await response.json()) as { folderId: null }).folderId).toBeNull()
  })

  it("refuses bad input", async () => {
    expect(
      (await fetch(`${base}/folders`, json("POST", { name: "  " }))).status
    ).toBe(400)
    expect((await fetch(`${base}/folders/99/photos`)).status).toBe(404)
    expect((await fetch(`${base}/photos/abc/file`)).status).toBe(404)
    const folder = library.createFolder("F")
    const saved = add(library, folder.id, photo())
    expect(
      (
        await fetch(
          `${base}/photos/${saved.id}`,
          json("PATCH", { folderId: 99 })
        )
      ).status
    ).toBe(400)
  })

  it("refuses pictures that were not edited here", async () => {
    const form = new FormData()
    form.set("file", new Blob([PNG], { type: "image/png" }), "raw.png")
    form.set("thumb", new Blob([bytes(7)]))
    const response = await fetch(`${base}/photos`, {
      method: "POST",
      body: form,
    })
    expect(response.status).toBe(422)
    expect(library.photos()).toEqual([])
  })

  it("never serves a stored file as anything but an image", async () => {
    const folder = library.createFolder("F")
    const form = new FormData()
    form.set("file", await stamped("html", "text/html"), "x.html")
    form.set("thumb", new Blob([bytes(7)]))
    const response = await fetch(`${base}/folders/${folder.id}/photos`, {
      method: "POST",
      body: form,
    })
    const saved = (await response.json()) as { id: number }
    const file = await fetch(`${base}/photos/${saved.id}/file`)
    expect(file.headers.get("content-type")).toBe("application/octet-stream")
  })
})

describe("backupScheduler", () => {
  it("backs up on flush only when a change is pending", async () => {
    const { backupScheduler, LATEST, SNAPSHOTS } = await import("./backup.ts")
    const { existsSync, readdirSync } = await import("node:fs")
    const dir = mkdtempSync(join(tmpdir(), "photoeditor-"))
    const library = new Library(":memory:")
    try {
      const dirs = [join(dir, "a"), join(dir, "b")]
      const backup = backupScheduler(library, dirs, 60_000)
      backup.flush()
      expect(existsSync(join(dirs[0], LATEST))).toBe(false)
      backup.schedule()
      backup.flush()
      for (const each of dirs) {
        expect(existsSync(join(each, LATEST))).toBe(true)
        expect(readdirSync(join(each, SNAPSHOTS))).toHaveLength(1)
      }
    } finally {
      library.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
