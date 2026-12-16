import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { handleApi, type ApiOptions } from "./api.ts"
import { checkPassword, hashPassword, Lockout, MAX_FAILURES } from "./auth.ts"
import { Library } from "./library.ts"

// Response bodies in these tests are read loosely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = any
const read = (response: Response): Promise<Body> => response.json()

describe("passwords", () => {
  it("hash with a salt and check in constant time", async () => {
    const stored = await hashPassword("correct horse")
    expect(stored).toMatch(/^scrypt\$16384\$8\$1\$/)
    expect(await hashPassword("correct horse")).not.toBe(stored)
    expect(await checkPassword("correct horse", stored)).toBe(true)
    expect(await checkPassword("wrong horse", stored)).toBe(false)
    expect(await checkPassword("x", "not a hash")).toBe(false)
  })
})

describe("Lockout", () => {
  it("locks a key after too many failures and lets it go later", () => {
    const lockout = new Lockout()
    for (let i = 0; i < MAX_FAILURES - 1; i++) lockout.fail("k", 0)
    expect(lockout.wait("k", 0)).toBe(0)
    lockout.fail("k", 0)
    expect(lockout.wait("k", 1000)).toBeGreaterThan(0)
    expect(lockout.wait("k", 16 * 60 * 1000)).toBe(0)
  })
})

describe("accounts over the API", () => {
  let library: Library
  let server: Server
  let base: string
  let options: ApiOptions

  beforeEach(async () => {
    library = new Library(":memory:")
    options = { lockout: new Lockout() }
    server = createServer((req, res) => {
      void handleApi(library, req, res, () => {}, options)
    })
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`
  })
  afterEach(async () => {
    await new Promise((done) => server.close(done))
    library.close()
  })

  const post = (path: string, body: unknown, cookie = "") =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(body),
    })
  /** Make an account on the server, as `pnpm users add` does, and sign in. */
  const make = async (account: {
    username: string
    password: string
    displayName?: string
  }) => {
    library.createUser(
      account.username,
      await hashPassword(account.password),
      account.displayName ?? account.username
    )
    return post("/auth/login", account)
  }
  const cookieOf = (response: Response) =>
    response.headers.get("set-cookie")!.split(";")[0]
  const get = (path: string, cookie = "") =>
    fetch(`${base}${path}`, { headers: { cookie } })

  it("signs in, stays signed in by cookie, and signs out", async () => {
    let state = await read(await get("/auth"))
    expect(state).toEqual({ user: null })
    const signup = await make({
      username: "Alex",
      password: "long enough",
      displayName: "Alex A",
    })
    expect(signup.status).toBe(200)
    const setCookie = signup.headers.get("set-cookie")!
    expect(setCookie).toMatch(/HttpOnly/)
    expect(setCookie).toMatch(/SameSite=Lax/)
    const cookie = cookieOf(signup)
    expect((await get("/me")).status).toBe(401)
    const me = await read(await get("/me", cookie))
    expect(me).toMatchObject({
      username: "Alex",
      displayName: "Alex A",
      settings: { toastPosition: "top-center" },
      avatar: null,
    })
    expect((await post("/auth/logout", {}, cookie)).status).toBe(204)
    expect((await get("/me", cookie)).status).toBe(401)
    state = await read(await get("/auth"))
    expect(state.user).toBeNull()
  })

  it("has no sign-up: accounts are made on the server", async () => {
    const response = await post("/auth/signup", {
      username: "alex",
      password: "long enough",
    })
    expect(response.status).toBe(404)
    expect(library.userCount()).toBe(0)
  })

  it("signs in with the right password, any username case", async () => {
    await make({ username: "Alex", password: "long enough" })
    expect(
      (await post("/auth/login", { username: "alex", password: "nope nope" }))
        .status
    ).toBe(401)
    const login = await post("/auth/login", {
      username: "ALEX",
      password: "long enough",
    })
    expect(login.status).toBe(200)
    expect((await get("/me", cookieOf(login))).status).toBe(200)
  })

  it("locks out after too many wrong passwords, even the right one", async () => {
    await make({ username: "alex", password: "long enough" })
    for (let i = 0; i < MAX_FAILURES; i++)
      await post("/auth/login", { username: "alex", password: "wrong one" })
    const locked = await post("/auth/login", {
      username: "alex",
      password: "long enough",
    })
    expect(locked.status).toBe(429)
    expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0)
  })

  it("keeps each person's folders and photos to themselves", async () => {
    const a = cookieOf(
      await make({ username: "alex", password: "long enough" })
    )
    const b = cookieOf(await make({ username: "sam", password: "long enough" }))
    const folder = await read(await post("/folders", { name: "Mine" }, a))
    expect(await read(await get("/folders", b))).toEqual([])
    expect((await get(`/folders/${folder.id}/photos`, b)).status).toBe(404)
    const rename = await fetch(`${base}/folders/${folder.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: b },
      body: JSON.stringify({ name: "Taken" }),
    })
    expect(rename.status).toBe(404)
    expect((await read(await get("/folders", a)))[0].name).toBe("Mine")
    expect((await get("/folders")).status).toBe(401)
  })

  it("gives the first account what was saved before accounts", async () => {
    // A folder with no owner, as an older library has.
    library.db
      .prepare(
        "INSERT INTO folders (name, created_at, position) VALUES (?, ?, ?)"
      )
      .run("Nov Dump", 0, 1)
    const a = cookieOf(
      await make({ username: "alex", password: "long enough" })
    )
    const b = cookieOf(await make({ username: "sam", password: "long enough" }))
    expect((await read(await get("/folders", a)))[0].name).toBe("Nov Dump")
    expect(await read(await get("/folders", b))).toEqual([])
  })

  it("saves settings and a profile photo; no password changes", async () => {
    const signup = await make({
      username: "alex",
      password: "long enough",
    })
    const cookie = cookieOf(signup)
    const other = cookieOf(
      await post("/auth/login", { username: "alex", password: "long enough" })
    )
    const patch = (body: unknown) =>
      fetch(`${base}/me`, {
        method: "PATCH",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify(body),
      })
    let me = await read(
      await patch({ settings: { toastPosition: "bottom-left" } })
    )
    expect(me.settings.toastPosition).toBe("bottom-left")
    me = await read(await patch({ settings: { toastPosition: "sideways" } }))
    expect(me.settings.toastPosition).toBe("top-center")
    // The profile photo sits bottom right by default, and can move; the
    // two never share a spot.
    expect(
      (await patch({ settings: { toastPosition: "bottom-right" } })).status
    ).toBe(400)
    me = await read(await patch({ settings: { avatarPosition: "top-left" } }))
    expect(me.settings).toEqual({
      toastPosition: "top-center",
      avatarPosition: "top-left",
    })
    expect(
      (await patch({ settings: { toastPosition: "top-left" } })).status
    ).toBe(400)
    me = await read(
      await patch({ settings: { toastPosition: "bottom-right" } })
    )
    expect(me.settings.toastPosition).toBe("bottom-right")
    me = await read(await patch({ displayName: "  Alex  " }))
    expect(me.displayName).toBe("Alex")

    const avatar = new Uint8Array([0xff, 0xd8, 1, 2, 3])
    me = await read(
      await fetch(`${base}/me/avatar`, {
        method: "PUT",
        headers: { "content-type": "image/jpeg", cookie },
        body: avatar,
      })
    )
    expect(me.avatar).toBeTypeOf("number")
    const back = await get("/me/avatar", cookie)
    expect(back.headers.get("content-type")).toBe("image/jpeg")
    expect([...new Uint8Array(await back.arrayBuffer())]).toEqual([...avatar])
    const notImage = await fetch(`${base}/me/avatar`, {
      method: "PUT",
      headers: { "content-type": "text/html", cookie },
      body: "<p>",
    })
    expect(notImage.status).toBe(400)

    // The cover photo works the same way, and can be taken away again.
    expect(me.cover).toBeNull()
    const cover = new Uint8Array([0xff, 0xd8, 9, 8, 7, 6])
    me = await read(
      await fetch(`${base}/me/cover`, {
        method: "PUT",
        headers: { "content-type": "image/jpeg", cookie },
        body: cover,
      })
    )
    expect(me.cover).toBeTypeOf("number")
    const coverBack = await get("/me/cover", cookie)
    expect([...new Uint8Array(await coverBack.arrayBuffer())]).toEqual([
      ...cover,
    ])
    me = await read(
      await fetch(`${base}/me/cover`, {
        method: "DELETE",
        headers: { cookie },
      })
    )
    expect(me.cover).toBeNull()
    expect((await get("/me/cover", cookie)).status).toBe(404)
    // The profile photo is untouched by all that.
    expect(me.avatar).toBeTypeOf("number")

    // Passwords are not changed through the app.
    const change = await fetch(`${base}/me/password`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ current: "long enough", next: "brand new pass" }),
    })
    expect(change.status).toBe(404)
    // Nothing changed: both sign-ins still work, with the old password.
    expect((await get("/me", other)).status).toBe(200)
    expect(
      (await post("/auth/login", { username: "alex", password: "long enough" }))
        .status
    ).toBe(200)
  })

  it("refuses changes sent from another site", async () => {
    const response = await fetch(`${base}/auth/login`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://evil.example",
      },
      body: JSON.stringify({ username: "alex", password: "long enough" }),
    })
    expect(response.status).toBe(403)
  })
})

describe("shared albums", () => {
  let library: Library
  let server: Server
  let base: string

  beforeEach(async () => {
    library = new Library(":memory:")
    server = createServer((req, res) => {
      void handleApi(library, req, res, () => {}, { lockout: new Lockout() })
    })
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`
  })
  afterEach(async () => {
    await new Promise((done) => server.close(done))
    library.close()
  })

  const call = (method: string, path: string, cookie: string, body?: unknown) =>
    fetch(`${base}${path}`, {
      method,
      headers: { "content-type": "application/json", cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  const account = async (username: string) => {
    library.createUser(
      username,
      await hashPassword("long enough"),
      `${username[0].toUpperCase()}${username.slice(1)} Person`
    )
    const response = await call("POST", "/auth/login", "", {
      username,
      password: "long enough",
    })
    const user: Body = await read(response)
    return {
      id: user.id as number,
      cookie: response.headers.get("set-cookie")!.split(";")[0],
    }
  }

  it("finds people by username or name, never yourself", async () => {
    const alex = await account("alex")
    await account("sam")
    await account("samantha")
    const found: Body = await read(
      await call("GET", "/people?q=sam", alex.cookie)
    )
    expect(found.map((p: Body) => p.username)).toEqual(["sam", "samantha"])
    expect(found[0]).toEqual({
      id: expect.any(Number),
      username: "sam",
      displayName: "Sam Person",
      avatar: null,
    })
    const byName: Body = await read(
      await call("GET", "/people?q=person", alex.cookie)
    )
    expect(byName.map((p: Body) => p.username)).toEqual(["sam", "samantha"])
    expect(await read(await call("GET", "/people?q=", alex.cookie))).toEqual([])
  })

  it("shares an album: members see it and add to it; only the owner manages it", async () => {
    const alex = await account("alex")
    const sam = await account("sam")
    const kim = await account("kim")
    const album: Body = await read(
      await call("POST", "/folders", alex.cookie, { name: "Trip" })
    )

    // Only the owner shares.
    expect(
      (
        await call("POST", `/folders/${album.id}/members`, sam.cookie, {
          userId: kim.id,
        })
      ).status
    ).toBe(404)
    const members: Body = await read(
      await call("POST", `/folders/${album.id}/members`, alex.cookie, {
        userId: sam.id,
      })
    )
    expect(members.map((p: Body) => p.username)).toEqual(["sam"])

    // Sam sees it, marked as shared by Alex; Kim does not.
    const samFolders: Body = await read(
      await call("GET", "/folders", sam.cookie)
    )
    expect(samFolders).toHaveLength(1)
    expect(samFolders[0]).toMatchObject({
      name: "Trip",
      mine: false,
      owner: { username: "alex" },
    })
    expect(await read(await call("GET", "/folders", kim.cookie))).toEqual([])
    const alexFolders: Body = await read(
      await call("GET", "/folders", alex.cookie)
    )
    expect(alexFolders[0]).toMatchObject({
      mine: true,
      members: [{ username: "sam" }],
    })

    // Sam cannot rename, recolour or delete it.
    expect(
      (
        await call("PATCH", `/folders/${album.id}`, sam.cookie, {
          name: "Mine now",
        })
      ).status
    ).toBe(403)
    expect(
      (await call("DELETE", `/folders/${album.id}`, sam.cookie)).status
    ).toBe(403)

    // Photos: Sam's go in, Alex sees them; Alex may delete them, not rename.
    const forSam = library.forUser(sam.id)
    const result = forSam.addPhoto(album.id, {
      name: "sam.png",
      type: "image/png",
      data: new TextEncoder().encode("sam's picture"),
      thumb: new Uint8Array([1]),
      edited: true,
    })
    expect(result.saved).toBe(true)
    const inAlbum: Body = await read(
      await call("GET", `/folders/${album.id}/photos`, alex.cookie)
    )
    expect(inAlbum.map((p: Body) => p.name)).toEqual(["sam.png"])
    const photoId = inAlbum[0].id
    expect(
      (await call("GET", `/photos/${photoId}/file`, alex.cookie)).status
    ).toBe(200)
    expect(
      (await call("GET", `/photos/${photoId}/file`, kim.cookie)).status
    ).toBe(404)
    await call("PATCH", `/photos/${photoId}`, alex.cookie, {
      name: "renamed.png",
    })
    expect(library.forUser(sam.id).photo(photoId)?.name).toBe("sam.png")

    // Sam leaves: the album is gone from Sam's row, Sam's photo goes back to Sam's Images.
    await call("DELETE", `/folders/${album.id}/members/me`, sam.cookie)
    expect(await read(await call("GET", "/folders", sam.cookie))).toEqual([])
    expect(library.forUser(sam.id).photo(photoId)?.folderId).toBeNull()
    expect(
      await read(await call("GET", `/folders/${album.id}/photos`, alex.cookie))
    ).toEqual([])
  })

  it("orders shared albums in each person's own row", async () => {
    const alex = await account("alex")
    const sam = await account("sam")
    const trip: Body = await read(
      await call("POST", "/folders", alex.cookie, { name: "Trip" })
    )
    const own: Body = await read(
      await call("POST", "/folders", sam.cookie, { name: "Mine" })
    )
    await call("POST", `/folders/${trip.id}/members`, alex.cookie, {
      userId: sam.id,
    })
    let row: Body = await read(await call("GET", "/folders", sam.cookie))
    expect(row.map((f: Body) => f.name)).toEqual(["Mine", "Trip"])
    expect(
      (
        await call("PUT", "/folders/order", sam.cookie, {
          ids: [trip.id, own.id],
        })
      ).status
    ).toBe(200)
    row = await read(await call("GET", "/folders", sam.cookie))
    expect(row.map((f: Body) => f.name)).toEqual(["Trip", "Mine"])
    // Alex's row is Alex's own.
    row = await read(await call("GET", "/folders", alex.cookie))
    expect(row.map((f: Body) => f.name)).toEqual(["Trip"])
  })
})

describe("photo links", () => {
  let library: Library
  let server: Server
  let base: string

  beforeEach(async () => {
    library = new Library(":memory:")
    server = createServer((req, res) => {
      void handleApi(library, req, res, () => {}, { lockout: new Lockout() })
    })
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`
  })
  afterEach(async () => {
    await new Promise((done) => server.close(done))
    library.close()
  })

  const call = (method: string, path: string, cookie = "") =>
    fetch(`${base}${path}`, { method, headers: { cookie } })
  const account = async (username: string) => {
    const user = library.createUser(
      username,
      await hashPassword("long enough"),
      `${username} person`
    )
    const response = await fetch(`${base}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password: "long enough" }),
    })
    return {
      id: user!.id,
      cookie: response.headers.get("set-cookie")!.split(";")[0],
    }
  }
  const save = (userId: number, name: string) => {
    const result = library.forUser(userId).addPhoto(null, {
      name,
      type: "image/png",
      data: new TextEncoder().encode(`pixels of ${name}`),
      thumb: new Uint8Array([1]),
      edited: true,
    })
    if (!result.saved) throw new Error("unexpected duplicate")
    return result.photo.id
  }

  it("shows a linked photo to anyone, and only while the link is on", async () => {
    const alex = await account("alex")
    const id = save(alex.id, "night.png")

    expect(
      await read(await call("GET", `/photos/${id}/link`, alex.cookie))
    ).toEqual({ token: null })
    const { token } = await read(
      await call("POST", `/photos/${id}/link`, alex.cookie)
    )
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/)
    // Asking again keeps the same link.
    expect(
      (await read(await call("POST", `/photos/${id}/link`, alex.cookie))).token
    ).toBe(token)

    // No cookie: the link alone is enough, for this one photo.
    const info = await read(await call("GET", `/public/${token}`))
    expect(info).toMatchObject({
      name: "night.png",
      type: "image/png",
      sharedBy: "alex person",
    })
    const image = await call("GET", `/public/${token}/image`)
    expect(image.status).toBe(200)
    expect(image.headers.get("content-type")).toBe("image/png")
    // Never cached, so turning the link off takes effect at once.
    expect(image.headers.get("cache-control")).toBe("no-store")
    expect(await image.text()).toBe("pixels of night.png")

    expect(
      (await call("DELETE", `/photos/${id}/link`, alex.cookie)).status
    ).toBe(204)
    expect((await call("GET", `/public/${token}`)).status).toBe(404)
    expect((await call("GET", `/public/${token}/image`)).status).toBe(404)
  })

  it("lets only the photo's owner make a link, and ends it with the photo", async () => {
    const alex = await account("alex")
    const sam = await account("sam")
    const id = save(alex.id, "mine.png")
    expect((await call("POST", `/photos/${id}/link`, sam.cookie)).status).toBe(
      404
    )
    expect((await call("POST", `/photos/${id}/link`)).status).toBe(401)
    const { token } = await read(
      await call("POST", `/photos/${id}/link`, alex.cookie)
    )
    library.forUser(alex.id).deletePhoto(id)
    expect((await call("GET", `/public/${token}`)).status).toBe(404)
  })

  it("refuses made-up and malformed tokens", async () => {
    expect((await call("GET", `/public/${"a".repeat(32)}`)).status).toBe(404)
    expect((await call("GET", "/public/short")).status).toBe(404)
    expect((await call("GET", `/public/${"a".repeat(31)}!`)).status).toBe(404)
  })
})
