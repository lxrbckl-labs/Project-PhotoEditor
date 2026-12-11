import { mkdtempSync, rmSync } from "node:fs"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { handleApi } from "./api.ts"
import { cleanName, Library, MAX_NAME } from "./library.ts"

const bytes = (...values: number[]) => new Uint8Array(values)
const photo = (name = "a.png") => ({
  name,
  type: "image/png",
  data: bytes(1, 2, 3),
  thumb: bytes(9),
  edited: true,
})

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

    const first = library.addPhoto(trip.id, photo("one.png"))
    const second = library.addPhoto(trip.id, photo("two.png"))
    expect(library.folder(trip.id)).toMatchObject({
      count: 2,
      cover: second.id,
      previews: [second.id, first.id],
    })
    expect(library.photos(trip.id).map((p) => p.id)).toEqual([
      second.id,
      first.id,
    ])
    const third = library.addPhoto(trip.id, photo("three.png"))
    const fourth = library.addPhoto(trip.id, photo("four.png"))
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
    const saved = library.addPhoto(folder.id, photo())
    expect(saved).toMatchObject({ name: "a.png", bytes: 3, edited: true })
    expect([...library.bytes(saved.id, "data")!]).toEqual([1, 2, 3])
    expect([...library.bytes(saved.id, "thumb")!]).toEqual([9])
  })

  it("renames and moves photos", () => {
    const a = library.createFolder("A")
    const b = library.createFolder("B")
    const saved = library.addPhoto(a.id, photo())
    library.updatePhoto(saved.id, { name: "new.png", folderId: b.id })
    expect(library.photo(saved.id)).toMatchObject({
      name: "new.png",
      folderId: b.id,
    })
    expect(library.photos(a.id)).toEqual([])
  })

  it("deleting a folder deletes its photos", () => {
    const folder = library.createFolder("F")
    const saved = library.addPhoto(folder.id, photo())
    expect(library.deleteFolder(folder.id)).toBe(true)
    expect(library.photo(saved.id)).toBeNull()
    expect(library.deleteFolder(folder.id)).toBe(false)
  })

  it("backs up to a readable copy", () => {
    const dir = mkdtempSync(join(tmpdir(), "photoeditor-"))
    try {
      library.addPhoto(library.createFolder("F").id, photo())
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
    form.set("file", new Blob([bytes(1, 2)], { type: "image/png" }), "x.png")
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
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1, 2])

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

  it("refuses bad input", async () => {
    expect(
      (await fetch(`${base}/folders`, json("POST", { name: "  " }))).status
    ).toBe(400)
    expect((await fetch(`${base}/folders/99/photos`)).status).toBe(404)
    expect((await fetch(`${base}/photos/abc/file`)).status).toBe(404)
    const folder = library.createFolder("F")
    const saved = library.addPhoto(folder.id, photo())
    expect(
      (
        await fetch(
          `${base}/photos/${saved.id}`,
          json("PATCH", { folderId: 99 })
        )
      ).status
    ).toBe(400)
  })

  it("never serves a stored file as anything but an image", async () => {
    const folder = library.createFolder("F")
    const form = new FormData()
    form.set("file", new Blob(["<script>"], { type: "text/html" }), "x.html")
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
  it("copies on flush only when a change is pending", async () => {
    const { backupScheduler } = await import("./api.ts")
    const { existsSync } = await import("node:fs")
    const dir = mkdtempSync(join(tmpdir(), "photoeditor-"))
    const library = new Library(":memory:")
    try {
      const targets = [
        join(dir, "a", "photoeditor.db"),
        join(dir, "b", "photoeditor.db"),
      ]
      const backup = backupScheduler(library, targets, 60_000)
      backup.flush()
      expect(existsSync(targets[0])).toBe(false)
      backup.schedule()
      backup.flush()
      expect(targets.every((target) => existsSync(target))).toBe(true)
    } finally {
      library.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
