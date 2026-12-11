import type { IncomingMessage, ServerResponse } from "node:http"

import { cleanName, isColor, type Library } from "./library.ts"
import { readStamp } from "../shared/marker.ts"

/**
 * The library's HTTP API, mounted at /api by both the dev server and the
 * production server.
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
 *                                            source?; ?folderId=). 422 unless the file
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
  library: Library,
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
  })
  if (!result.saved)
    throw new HttpError(409, "This picture is already saved.", result.existing)
  return result.photo
}

/** A folder id from a request, or null for the queue. */
function folderIdFrom(library: Library, raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null
  const id = Number(raw)
  if (!Number.isInteger(id) || !library.folder(id))
    throw new HttpError(400, "No such folder.")
  return id
}

/**
 * Handle one request under /api. `onChange` runs after anything that changes
 * the library, so the caller can schedule a backup.
 */
export async function handleApi(
  library: Library,
  req: IncomingMessage,
  res: ServerResponse,
  onChange: () => void = () => {}
): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost")
  const path = url.pathname.replace(/^\/api/, "").replace(/\/+$/, "")
  const parts = path.split("/").filter(Boolean)
  const method = req.method ?? "GET"
  const id = Number(parts[1])
  const changed = (status: number, value?: unknown) => {
    onChange()
    send(res, status, value)
  }

  try {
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
      if (parts.length === 2) {
        if (method === "PATCH") {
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
          library.deleteFolder(id)
          return changed(204)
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

/**
 * Debounced backup: after the library changes, wait for `delayMs` of quiet
 * and then copy it to each path in `targets`. A failed copy is logged and
 * retried on the next change. `flush` copies at once if a copy is pending,
 * for shutdown.
 */
export function backupScheduler(
  library: Library,
  targets: string[],
  delayMs = 30_000
): { schedule: () => void; flush: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null
  const run = () => {
    timer = null
    for (const target of targets) {
      try {
        library.backupTo(target)
      } catch (error) {
        console.error(`Backup to ${target} failed:`, error)
      }
    }
  }
  return {
    schedule() {
      if (targets.length === 0) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(run, delayMs)
      timer.unref?.()
    },
    flush() {
      if (!timer) return
      clearTimeout(timer)
      run()
    },
  }
}
