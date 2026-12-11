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
    options = { signup: "first-only", lockout: new Lockout() }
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
  const cookieOf = (response: Response) =>
    response.headers.get("set-cookie")!.split(";")[0]
  const get = (path: string, cookie = "") =>
    fetch(`${base}${path}`, { headers: { cookie } })

  it("signs up, stays signed in by cookie, and signs out", async () => {
    let state = await read(await get("/auth"))
    expect(state).toEqual({ user: null, canSignUp: true })
    const signup = await post("/auth/signup", {
      username: "Alex",
      password: "long enough",
      displayName: "Alex A",
    })
    expect(signup.status).toBe(201)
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
    expect(state.canSignUp).toBe(false)
  })

  it("closes sign-up after the first account unless it is open", async () => {
    await post("/auth/signup", { username: "alex", password: "long enough" })
    expect(
      (await post("/auth/signup", { username: "sam", password: "long enough" }))
        .status
    ).toBe(403)
    options.signup = "open"
    expect(
      (
        await post("/auth/signup", {
          username: "ALEX",
          password: "long enough",
        })
      ).status
    ).toBe(409)
    expect(
      (await post("/auth/signup", { username: "sam", password: "long enough" }))
        .status
    ).toBe(201)
    expect(
      (await post("/auth/signup", { username: "x", password: "long enough" }))
        .status
    ).toBe(400)
    expect(
      (await post("/auth/signup", { username: "kim", password: "short" }))
        .status
    ).toBe(400)
  })

  it("signs in with the right password, any username case", async () => {
    await post("/auth/signup", { username: "Alex", password: "long enough" })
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
    await post("/auth/signup", { username: "alex", password: "long enough" })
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
    options.signup = "open"
    const a = cookieOf(
      await post("/auth/signup", { username: "alex", password: "long enough" })
    )
    const b = cookieOf(
      await post("/auth/signup", { username: "sam", password: "long enough" })
    )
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
    options.signup = "open"
    const a = cookieOf(
      await post("/auth/signup", { username: "alex", password: "long enough" })
    )
    const b = cookieOf(
      await post("/auth/signup", { username: "sam", password: "long enough" })
    )
    expect((await read(await get("/folders", a)))[0].name).toBe("Nov Dump")
    expect(await read(await get("/folders", b))).toEqual([])
  })

  it("saves settings, a profile photo and a new password", async () => {
    const signup = await post("/auth/signup", {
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

    const change = (current: string, next: string) =>
      fetch(`${base}/me/password`, {
        method: "PUT",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ current, next }),
      })
    expect((await change("wrong pass", "brand new pass")).status).toBe(401)
    expect((await change("long enough", "brand new pass")).status).toBe(204)
    // This browser stays signed in; every other one is signed out.
    expect((await get("/me", cookie)).status).toBe(200)
    expect((await get("/me", other)).status).toBe(401)
    expect(
      (
        await post("/auth/login", {
          username: "alex",
          password: "brand new pass",
        })
      ).status
    ).toBe(200)
  })

  it("refuses changes sent from another site", async () => {
    const response = await fetch(`${base}/auth/signup`, {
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
