import { SIGNED_OUT } from "./auth"

/**
 * The photo library on the server: folders of saved photos. See
 * `server/api.ts` for the routes. The types mirror `server/library.ts`.
 */

/**
 * Folder colours, from the Heatwave background's palette plus the night glow
 * orange. `front` is the flap's gradient, `back` the panel behind it. The
 * names must match COLOR_NAMES in server/library.ts.
 */
export const FOLDER_COLORS = {
  indigo: { label: "Indigo", front: ["#8a7be0", "#4a3a9c"], back: "#33296e" },
  periwinkle: {
    label: "Periwinkle",
    front: ["#c4d7f6", "#8eb2ea"],
    back: "#5f83bd",
  },
  olive: { label: "Olive", front: ["#a5c26a", "#6e8c3c"], back: "#4d6528" },
  mint: { label: "Mint", front: ["#f3fcfb", "#d6f2ef"], back: "#9fc9c3" },
  sand: { label: "Sand", front: ["#f9e7bd", "#f2d48c"], back: "#c9a556" },
  ember: { label: "Ember", front: ["#fdba74", "#f97316"], back: "#c2410c" },
} as const

export type FolderColor = keyof typeof FOLDER_COLORS

/** Someone else, as the app may show them. */
export type Person = {
  id: number
  username: string
  displayName: string
  /** Changes when their profile photo does, or null when there is none. */
  avatar: number | null
}

/** A person's profile photo address, or null when they have none. */
export const personAvatarUrl = (person: Person) =>
  person.avatar === null
    ? null
    : `/api/people/${person.id}/avatar?v=${person.avatar}`

export type Folder = {
  id: number
  name: string
  color: FolderColor
  /** True when it is yours; false when someone shared it with you. */
  mine: boolean
  /** Whose album it is. */
  owner: Person
  /** Who else it is shared with. */
  members: Person[]
  createdAt: number
  count: number
  /** Id of the newest photo, or null when the folder is empty. */
  cover: number | null
  /** Ids of its newest photos, newest first, at most three. */
  previews: number[]
}

export type Photo = {
  id: number
  /** Who saved it. */
  ownerId: number
  /** Its folder, or null while it is only in the Images queue. */
  folderId: number | null
  name: string
  type: string
  bytes: number
  /** True when it was saved from the editor with a look applied. */
  edited: boolean
  createdAt: number
  /** SHA-256 of the stored bytes. */
  hash: string
  /** SHA-256 of the original it was made from. */
  sourceHash: string
}

/** Thrown when a picture is already saved; `photo` is the saved one. */
export class DuplicateError extends Error {
  readonly photo: Photo
  constructor(message: string, photo: Photo) {
    super(message)
    this.photo = photo
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, init)
  // Signed out (the session ran out, or another tab signed out): the app
  // goes back to the sign-in screen.
  if (response.status === 401) window.dispatchEvent(new Event(SIGNED_OUT))
  if (!response.ok) {
    let message = `The library answered ${response.status}.`
    let body: { error?: string; photo?: Photo } = {}
    try {
      body = (await response.json()) as typeof body
      if (body.error) message = body.error
    } catch {
      // Not JSON: keep the status message.
    }
    if (response.status === 409 && body.photo)
      throw new DuplicateError(message, body.photo)
    throw new Error(message)
  }
  return (response.status === 204 ? undefined : await response.json()) as T
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
})

export const fileUrl = (id: number) => `/api/photos/${id}/file`
export const thumbUrl = (id: number) => `/api/photos/${id}/thumb`

export const listFolders = () => call<Folder[]>("/folders")
export const createFolder = (name: string) =>
  call<Folder>("/folders", json("POST", { name }))
export const renameFolder = (id: number, name: string) =>
  call<Folder>(`/folders/${id}`, json("PATCH", { name }))
/** Save the folders' order; `ids` lists every folder once. */
export const reorderFolders = (ids: number[]) =>
  call<Folder[]>("/folders/order", json("PUT", { ids }))
export const setFolderColor = (id: number, color: FolderColor) =>
  call<Folder>(`/folders/${id}`, json("PATCH", { color }))
/** People to share with: a username or name containing the text, never you. */
export const searchPeople = (text: string) =>
  call<Person[]>(`/people?q=${encodeURIComponent(text)}`)
/** Share one of your albums with someone; returns everyone it is shared with. */
export const shareFolder = (folderId: number, userId: number) =>
  call<Person[]>(`/folders/${folderId}/members`, json("POST", { userId }))
/** Take someone out of your album, or ("me") leave one shared with you. */
export const unshareFolder = (folderId: number, userId: number | "me") =>
  call<Person[]>(`/folders/${folderId}/members/${userId}`, {
    method: "DELETE",
  })
export const deleteFolder = (id: number) =>
  call<void>(`/folders/${id}`, { method: "DELETE" })

/** Every saved photo, newest first: the Images queue. */
export const listAllPhotos = () => call<Photo[]>("/photos")
export const listPhotos = (folderId: number) =>
  call<Photo[]>(`/folders/${folderId}/photos`)
/** Rename a photo, or move it to a folder or (null) back to the queue. */
export const updatePhoto = (
  id: number,
  change: { name?: string; folderId?: number | null }
) => call<Photo>(`/photos/${id}`, json("PATCH", change))
/** A photo's share link token, or null when it is not shared. */
export const getPhotoLink = (id: number) =>
  call<{ token: string | null }>(`/photos/${id}/link`).then((r) => r.token)
/** Share a photo by link: its existing link, or a new one. */
export const createPhotoLink = (id: number) =>
  call<{ token: string }>(`/photos/${id}/link`, { method: "POST" }).then(
    (r) => r.token
  )
/** Turn a photo's link off, so it shows nothing any more. */
export const deletePhotoLink = (id: number) =>
  call<void>(`/photos/${id}/link`, { method: "DELETE" })
/** The address a share link opens. */
export const linkUrl = (token: string) => `${window.location.origin}/s/${token}`
/** The token in a share link's address (`/s/<token>`), or null. */
export const linkToken = (path: string) =>
  /^\/s\/([A-Za-z0-9_-]{32})\/?$/.exec(path)?.[1] ?? null

export const deletePhoto = (id: number) =>
  call<void>(`/photos/${id}`, { method: "DELETE" })

/** Longest side of a stored thumbnail, in pixels. */
const THUMB_SIDE = 400

/** A small JPEG of the photo for folder grids. */
export async function makeThumb(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, {
    imageOrientation: "from-image",
  })
  try {
    const scale = Math.min(
      1,
      THUMB_SIDE / Math.max(bitmap.width, bitmap.height)
    )
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext("2d")
    if (!context) throw new Error("Could not make a thumbnail.")
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.82)
    )
    if (!blob) throw new Error("Could not make a thumbnail.")
    return blob
  } finally {
    bitmap.close()
  }
}

/**
 * Save a photo into a folder, or into the Images queue when `folderId` is
 * null. `edited` marks one saved with a look applied; `source` is the
 * original it was edited from, so the same picture is never saved twice.
 * Throws DuplicateError when it is already saved, in any folder or none.
 */
export async function storePhoto(
  folderId: number | null,
  file: Blob,
  name: string,
  edited: boolean,
  source?: Blob,
  /** The original's SHA-256, when the original itself is not at hand. */
  sourceHash?: string
): Promise<Photo> {
  const form = new FormData()
  form.set("file", file, name)
  form.set("thumb", await makeThumb(file), "thumb.jpg")
  form.set("name", name)
  form.set("edited", String(edited))
  if (source) form.set("source", source, "source")
  else if (sourceHash) form.set("sourceHash", sourceHash)
  const query = folderId === null ? "" : `?folderId=${folderId}`
  return call<Photo>(`/photos${query}`, { method: "POST", body: form })
}

/**
 * SHA-256 of a file as hex, or null where the browser does not offer it
 * (pages served over plain http to another device). The server checks for
 * duplicates either way; this lets the editor know before saving.
 */
export async function hashFile(file: Blob): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer())
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
}

/** True when a photo with this original or these bytes is already saved. */
export function isSaved(photos: Photo[] | null, hash: string | undefined) {
  if (!photos || !hash) return false
  return photos.some(
    (photo) => photo.hash === hash || photo.sourceHash === hash
  )
}

/** The stored photo as a File, to open it in the editor. */
export async function fetchPhoto(photo: Photo): Promise<File> {
  const response = await fetch(fileUrl(photo.id))
  if (!response.ok) throw new Error("Could not load that photo.")
  return new File([await response.blob()], photo.name, { type: photo.type })
}
