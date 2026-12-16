import type { IncomingMessage, ServerResponse } from "node:http"

import {
  checkPassword,
  Lockout,
  newSession,
  sameOrigin,
  SESSION_DAYS,
  sessionCookie,
  sessionSecret,
  tokenFor,
} from "./auth.ts"
import {
  cleanName,
  cleanSettings,
  isColor,
  isSha256,
  type Library,
  type User,
  type UserLibrary,
} from "./library.ts"
import { readStamp } from "../shared/marker.ts"

/**
 * The library's HTTP API, mounted at /api by both the dev server and the
 * production server. Everything but /api/auth needs a signed-in person,
 * and only ever sees that person's folders and photos.
 *
 *   GET    /api/auth                         {user | null}
 *
 * There is no sign-up: this is a private app, and accounts are made on the
 * server with `pnpm users add` (scripts/users.ts).
 *
 *   POST   /api/auth/login   {username, password}  sign in (401 wrong,
 *                                            429 locked out for a while)
 *   POST   /api/auth/logout                  sign out
 *   GET    /api/me                           the signed-in person
 *   PATCH  /api/me  {displayName?, settings?}  change them
 *   (No password changes here: `pnpm users password` on the server.)
 *   GET    /api/me/avatar                    the profile photo
 *   PUT    /api/me/avatar    (image body)    set it; DELETE clears it
 *   GET    /api/me/cover                     the cover photo behind the profile
 *   PUT    /api/me/cover     (image body)    set it; DELETE clears it
 *
 *   GET    /api/folders                      list folders
 *   POST   /api/folders          {name}      create a folder
 *   PATCH  /api/folders/:id  {name?, color?}  rename or recolour it
 *   DELETE /api/folders/:id                  delete it; its photos go back to the queue
 *   PUT    /api/folders/order    {ids}       set the folders' order
 *   GET    /api/folders/:id/photos           list its photos, newest first
 *   POST   /api/folders/:id/photos           add a photo to it (as POST /api/photos)
 *   GET    /api/photos                       every photo, newest first (the Images queue)
 *   POST   /api/photos                       save a photo (multipart: file, thumb, name,
 *                                            source? or sourceHash?; ?folderId=). 422 unless the file
 *                                            carries Photo Editor's mark (server/marker.ts);
 *                                            409 with the saved photo when the picture is
 *                                            already saved
 *   GET    /api/photos/:id/file              the photo itself
 *   GET    /api/photos/:id/thumb             its thumbnail
 *   PATCH  /api/photos/:id  {name?, folderId?}  rename or move it (folderId null: the queue)
 *   DELETE /api/photos/:id                   delete it
 */

/** Largest request body accepted: one photo plus its thumbnail. */
export const MAX_BODY = 200 * 1024 * 1024

class HttpError extends Error {
  readonly status: number
  /** Sent along with the message, such as the photo a duplicate matched. */
  readonly photo: unknown
  constructor(status: number, message: string, photo?: unknown) {
    super(message)
    this.status = status
    this.photo = photo
  }
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on("data", (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(new HttpError(413, "That file is too large."))
        req.destroy()
      } else chunks.push(chunk)
    })
    req.on("end", () => resolve(Buffer.concat(chunks)))
    req.on("error", reject)
  })
}

async function readJson(
  req: IncomingMessage
): Promise<Record<string, unknown>> {
  try {
    const value: unknown = JSON.parse((await readBody(req)).toString("utf8"))
    if (value && typeof value === "object")
      return value as Record<string, unknown>
  } catch {
    // Fall through to the error below.
  }
  throw new HttpError(400, "Expected a JSON object.")
}

async function readForm(req: IncomingMessage): Promise<FormData> {
  const body = await readBody(req)
  try {
    return await new Response(body, {
      headers: { "content-type": req.headers["content-type"] ?? "" },
    }).formData()
  } catch {
    throw new HttpError(400, "Expected a multipart form.")
  }
}

function send(res: ServerResponse, status: number, value?: unknown) {
  res.statusCode = status
  if (value === undefined) {
    res.end()
    return
  }
  res.setHeader("Content-Type", "application/json")
  res.setHeader("Cache-Control", "no-store")
  res.end(JSON.stringify(value))
}

function name(raw: unknown): string {
  const clean = cleanName(raw)
  if (!clean) throw new HttpError(400, "A name is required.")
  return clean
}

/** Only images go in, so a stored file is never served as a page. */
function imageType(raw: string): string {
  return /^image\/(png|jpeg|webp|gif|avif|heic|heif)$/.test(raw)
    ? raw
    : "application/octet-stream"
}

/** Save the photo in a multipart request, into `folderId` or the queue. */
async function savePhoto(
  library: UserLibrary,
  req: IncomingMessage,
  folderId: number | null
) {
  const form = await readForm(req)
  const file = form.get("file")
  const thumb = form.get("thumb")
  const source = form.get("source")
  if (!(file instanceof Blob) || !(thumb instanceof Blob))
    throw new HttpError(400, "A file and a thumbnail are required.")
  const data = new Uint8Array(await file.arrayBuffer())
  // Only pictures edited here go in: they carry Photo Editor's mark.
  if (!readStamp(data))
    throw new HttpError(
      422,
      "Only photos edited in Photo Editor can be saved. Open it in the editor, give it a look, then save."
    )
  const result = library.addPhoto(folderId, {
    name: name(form.get("name") ?? (file instanceof File ? file.name : "")),
    type: imageType(file.type),
    data,
    thumb: new Uint8Array(await thumb.arrayBuffer()),
    edited: true,
    source:
      source instanceof Blob
        ? new Uint8Array(await source.arrayBuffer())
        : undefined,
    // From an import: the original's hash, kept from the export.
    sourceHash: isSha256(form.get("sourceHash"))
      ? (form.get("sourceHash") as string)
      : undefined,
  })
  if (!result.saved)
    throw new HttpError(409, "This picture is already saved.", result.existing)
  return result.photo
}

/** A folder id from a request, or null for the queue. */
function folderIdFrom(library: UserLibrary, raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null
  const id = Number(raw)
  if (!Number.isInteger(id) || !library.folder(id))
    throw new HttpError(400, "No such folder.")
  return id
}

export type ApiOptions = {
  /** Counts wrong passwords; share one per server. */
  lockout?: Lockout
}

const sharedLockout = new Lockout()

/** The client's address, as Caddy or the socket reports it. */
function address(req: IncomingMessage): string {
  const forwarded = req.headers["x-forwarded-for"]
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)
    ?.split(",")[0]
    ?.trim()
  return first || req.socket.remoteAddress || "unknown"
}

/** Sign this browser in as `user`: a new session and its cookie. */
function signIn(
  library: Library,
  req: IncomingMessage,
  res: ServerResponse,
  user: User
) {
  const { secret, token } = newSession()
  library.createSession(
    user.id,
    token,
    Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000
  )
  res.setHeader("Set-Cookie", sessionCookie(req, secret))
}

/**
 * Handle one request under /api. `onChange` runs after anything that changes
 * the library, so the caller can schedule a backup.
 */
export async function handleApi(
  library: Library,
  req: IncomingMessage,
  res: ServerResponse,
  onChange: () => void = () => {},
  options: ApiOptions = {}
): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost")
  const path = url.pathname.replace(/^\/api/, "").replace(/\/+$/, "")
  const parts = path.split("/").filter(Boolean)
  const method = req.method ?? "GET"
  const lockout = options.lockout ?? sharedLockout
  const changed = (status: number, value?: unknown) => {
    onChange()
    send(res, status, value)
  }

  try {
    // Changes only from this site's own pages.
    if (method !== "GET" && method !== "HEAD" && !sameOrigin(req))
      throw new HttpError(403, "Not from this site.")

    const secret = sessionSecret(req)
    const user = secret ? library.sessionUser(tokenFor(secret)) : null

    if (parts[0] === "auth") {
      if (parts.length === 1 && method === "GET")
        return send(res, 200, { user })
      if (parts[1] === "login" && method === "POST") {
        const body = await readJson(req)
        const username =
          typeof body.username === "string"
            ? body.username.trim().toLowerCase()
            : ""
        const keys = [`user:${username}`, `ip:${address(req)}`]
        const wait = Math.max(...keys.map((key) => lockout.wait(key)))
        if (wait > 0) {
          res.setHeader("Retry-After", String(Math.ceil(wait / 1000)))
          throw new HttpError(
            429,
            `Too many wrong passwords. Try again in ${Math.ceil(wait / 60000)} minutes.`
          )
        }
        const found = library.login(username)
        const ok =
          found !== null &&
          typeof body.password === "string" &&
          (await checkPassword(body.password, found.password))
        if (!ok || !found) {
          keys.forEach((key) => lockout.fail(key))
          throw new HttpError(401, "Wrong username or password.")
        }
        keys.forEach((key) => lockout.succeed(key))
        library.pruneSessions()
        signIn(library, req, res, found.user)
        return send(res, 200, found.user)
      }
      if (parts[1] === "logout" && method === "POST") {
        if (secret) library.deleteSession(tokenFor(secret))
        res.setHeader("Set-Cookie", sessionCookie(req, null))
        return send(res, 204)
      }
      throw new HttpError(404, "Not found.")
    }

    // A shared link: one photo, for anyone who has the link, read only.
    if (parts[0] === "public" && (method === "GET" || method === "HEAD")) {
      const token = parts[1] ?? ""
      res.setHeader("X-Robots-Tag", "noindex")
      if (parts.length === 2) {
        const photo = library.linkedPhoto(token)
        if (!photo) throw new HttpError(404, "This link doesn't work anymore.")
        res.setHeader("Cache-Control", "no-store")
        return send(res, 200, photo)
      }
      if (parts.length === 3 && parts[2] === "image") {
        const photo = library.linkedPhoto(token)
        const bytes = photo && library.linkedBytes(token)
        if (!photo || !bytes)
          throw new HttpError(404, "This link doesn't work anymore.")
        res.statusCode = 200
        res.setHeader("Content-Type", photo.type)
        res.setHeader("Content-Length", String(bytes.byteLength))
        res.setHeader("X-Content-Type-Options", "nosniff")
        // Never kept, so a link that is turned off stops working at once.
        res.setHeader("Cache-Control", "no-store")
        if (url.searchParams.has("download"))
          res.setHeader(
            "Content-Disposition",
            `attachment; filename*=UTF-8''${encodeURIComponent(photo.name)}`
          )
        res.end(method === "HEAD" ? undefined : bytes)
        return
      }
      throw new HttpError(404, "Not found.")
    }

    if (!user) throw new HttpError(401, "Sign in first.")

    if (parts[0] === "me") {
      if (parts.length === 1) {
        if (method === "GET") return send(res, 200, user)
        if (method === "PATCH") {
          const body = await readJson(req)
          const wanted = { ...user.settings, ...(body.settings as object) }
          if (
            body.settings !== undefined &&
            wanted.toastPosition === wanted.avatarPosition
          )
            throw new HttpError(
              400,
              "Notifications and your profile photo can't share a spot."
            )
          return changed(
            200,
            library.updateUser(user.id, {
              displayName:
                body.displayName === undefined
                  ? undefined
                  : name(body.displayName),
              settings:
                body.settings === undefined
                  ? undefined
                  : cleanSettings({
                      ...user.settings,
                      ...(body.settings as object),
                    }),
            })
          )
        }
      }
      // The profile photo and the cover photo work the same way.
      if (parts[1] === "avatar" || parts[1] === "cover") {
        const cover = parts[1] === "cover"
        const what = cover ? "cover photo" : "profile photo"
        const limit = (cover ? 8 : 5) * 1024 * 1024
        if (method === "GET" || method === "HEAD") {
          const avatar = cover
            ? library.cover(user.id)
            : library.avatar(user.id)
          if (!avatar) throw new HttpError(404, `No ${what}.`)
          res.statusCode = 200
          res.setHeader("Content-Type", imageType(avatar.type))
          res.setHeader("X-Content-Type-Options", "nosniff")
          // The app asks with ?v=<when it changed>, so it can be kept.
          res.setHeader("Cache-Control", "private, max-age=31536000, immutable")
          res.end(method === "HEAD" ? undefined : avatar.data)
          return
        }
        if (method === "PUT") {
          const type = imageType(String(req.headers["content-type"] ?? ""))
          if (type === "application/octet-stream")
            throw new HttpError(400, `A ${what} must be an image.`)
          const data = new Uint8Array(await readBody(req))
          if (data.byteLength === 0 || data.byteLength > limit)
            throw new HttpError(413, `That ${what} is too large.`)
          return changed(
            200,
            cover
              ? library.setCover(user.id, { data, type })
              : library.setAvatar(user.id, { data, type })
          )
        }
        if (method === "DELETE")
          return changed(
            200,
            cover
              ? library.setCover(user.id, null)
              : library.setAvatar(user.id, null)
          )
      }
      throw new HttpError(404, "Not found.")
    }

    // Anyone signed in can see others' profile photos (shown when sharing).
    if (
      parts[0] === "people" &&
      parts.length === 3 &&
      parts[2] === "avatar" &&
      (method === "GET" || method === "HEAD")
    ) {
      const avatar = library.avatar(Number(parts[1]))
      if (!avatar) throw new HttpError(404, "No profile photo.")
      res.statusCode = 200
      res.setHeader("Content-Type", imageType(avatar.type))
      res.setHeader("X-Content-Type-Options", "nosniff")
      res.setHeader("Cache-Control", "private, max-age=31536000, immutable")
      res.end(method === "HEAD" ? undefined : avatar.data)
      return
    }

    await handleLibrary(
      library.forUser(user.id),
      req,
      res,
      url,
      parts,
      method,
      changed
    )
  } catch (error) {
    if (res.headersSent) return
    if (error instanceof HttpError)
      send(res, error.status, {
        error: error.message,
        ...(error.photo ? { photo: error.photo } : {}),
      })
    else {
      console.error(error)
      send(res, 500, { error: "Something went wrong saving that." })
    }
  }
}

/** The folder and photo routes, for one signed-in person. */
async function handleLibrary(
  library: UserLibrary,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  parts: string[],
  method: string,
  changed: (status: number, value?: unknown) => void
): Promise<void> {
  const id = Number(parts[1])
  {
    if (parts[0] === "people" && parts.length === 1 && method === "GET")
      return send(
        res,
        200,
        library.searchPeople(url.searchParams.get("q") ?? "")
      )

    if (parts[0] === "folders" && parts.length === 1) {
      if (method === "GET") return send(res, 200, library.folders())
      if (method === "POST") {
        const body = await readJson(req)
        return changed(201, library.createFolder(name(body.name)))
      }
    }

    if (parts[0] === "folders" && parts[1] === "order" && parts.length === 2) {
      if (method === "PUT") {
        const body = await readJson(req)
        const ids = Array.isArray(body.ids) ? body.ids.map(Number) : []
        if (!library.reorderFolders(ids))
          throw new HttpError(400, "The order must list every folder once.")
        return changed(200, library.folders())
      }
      throw new HttpError(405, "Use PUT.")
    }

    if (parts[0] === "folders" && parts.length >= 2) {
      if (!Number.isInteger(id) || !library.folder(id))
        throw new HttpError(404, "No such folder.")
      const ownerOnly = () => {
        if (!library.owns(id))
          throw new HttpError(403, "Only the album's owner can do that.")
      }
      if (parts.length === 2) {
        if (method === "PATCH") {
          ownerOnly()
          const body = await readJson(req)
          if (body.color !== undefined && !isColor(body.color))
            throw new HttpError(400, "Unknown folder colour.")
          if (body.name === undefined && body.color === undefined)
            throw new HttpError(400, "Nothing to change.")
          if (body.name !== undefined) library.renameFolder(id, name(body.name))
          if (isColor(body.color)) library.setFolderColor(id, body.color)
          return changed(200, library.folder(id))
        }
        if (method === "DELETE") {
          ownerOnly()
          library.deleteFolder(id)
          return changed(204)
        }
      }
      if (parts[2] === "members") {
        if (parts.length === 3 && method === "GET")
          return send(res, 200, library.members(id))
        if (parts.length === 3 && method === "POST") {
          ownerOnly()
          const body = await readJson(req)
          if (!library.share(id, Number(body.userId)))
            throw new HttpError(400, "No such person to share with.")
          return changed(200, library.members(id))
        }
        if (parts.length === 4 && method === "DELETE") {
          const userId = parts[3] === "me" ? library.userId : Number(parts[3])
          if (!library.unshare(id, userId))
            throw new HttpError(404, "They are not in this album.")
          return changed(200, library.members(id))
        }
      }
      if (parts.length === 3 && parts[2] === "photos") {
        if (method === "GET") return send(res, 200, library.photos(id))
        if (method === "POST")
          return changed(201, await savePhoto(library, req, id))
      }
    }

    if (parts[0] === "photos" && parts.length === 1) {
      if (method === "GET") return send(res, 200, library.photos())
      if (method === "POST") {
        // The folder comes in the query string so the form is read once.
        const folderId = folderIdFrom(library, url.searchParams.get("folderId"))
        return changed(201, await savePhoto(library, req, folderId))
      }
    }

    if (parts[0] === "photos" && parts.length >= 2) {
      const photo = Number.isInteger(id) ? library.photo(id) : null
      if (!photo) throw new HttpError(404, "No such photo.")
      if (
        parts.length === 3 &&
        (parts[2] === "file" || parts[2] === "thumb") &&
        (method === "GET" || method === "HEAD")
      ) {
        const bytes = library.bytes(id, parts[2] === "file" ? "data" : "thumb")!
        res.statusCode = 200
        res.setHeader(
          "Content-Type",
          parts[2] === "file" ? photo.type : "image/jpeg"
        )
        res.setHeader("Content-Length", String(bytes.byteLength))
        res.setHeader("X-Content-Type-Options", "nosniff")
        // A photo's bytes never change under the same id.
        res.setHeader("Cache-Control", "private, max-age=31536000, immutable")
        if (parts[2] === "file" && url.searchParams.has("download"))
          res.setHeader(
            "Content-Disposition",
            `attachment; filename*=UTF-8''${encodeURIComponent(photo.name)}`
          )
        res.end(method === "HEAD" ? undefined : bytes)
        return
      }
      // The photo's share link: read it, make it, or turn it off.
      if (parts.length === 3 && parts[2] === "link") {
        if (method === "GET")
          return send(res, 200, { token: library.photoLink(id) })
        if (method === "POST") {
          const token = library.createPhotoLink(id)
          if (!token)
            throw new HttpError(
              403,
              "Only the person who saved it can share it."
            )
          return changed(200, { token })
        }
        if (method === "DELETE") {
          library.deletePhotoLink(id)
          return changed(204)
        }
      }
      if (parts.length === 2) {
        if (method === "PATCH") {
          const body = await readJson(req)
          const change: { name?: string; folderId?: number | null } = {}
          if (body.name !== undefined) change.name = name(body.name)
          if (body.folderId !== undefined)
            change.folderId = folderIdFrom(library, body.folderId)
          return changed(200, library.updatePhoto(id, change))
        }
        if (method === "DELETE") {
          library.deletePhoto(id)
          return changed(204)
        }
      }
    }

    throw new HttpError(404, "Not found.")
  }
}
