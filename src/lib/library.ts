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

export type Folder = {
  id: number
  name: string
  color: FolderColor
  createdAt: number
  count: number
  /** Id of the newest photo, or null when the folder is empty. */
  cover: number | null
  /** Ids of its newest photos, newest first, at most three. */
  previews: number[]
}

export type Photo = {
  id: number
  folderId: number
  name: string
  type: string
  bytes: number
  /** True when it was saved from the editor with a look applied. */
  edited: boolean
  createdAt: number
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, init)
  if (!response.ok) {
    let message = `The library answered ${response.status}.`
    try {
      const body = (await response.json()) as { error?: string }
      if (body.error) message = body.error
    } catch {
      // Not JSON: keep the status message.
    }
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
export const deleteFolder = (id: number) =>
  call<void>(`/folders/${id}`, { method: "DELETE" })

export const listPhotos = (folderId: number) =>
  call<Photo[]>(`/folders/${folderId}/photos`)
export const updatePhoto = (
  id: number,
  change: { name?: string; folderId?: number }
) => call<Photo>(`/photos/${id}`, json("PATCH", change))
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

/** Store a photo in a folder. `edited` marks one saved with a look applied. */
export async function storePhoto(
  folderId: number,
  file: Blob,
  name: string,
  edited: boolean
): Promise<Photo> {
  const form = new FormData()
  form.set("file", file, name)
  form.set("thumb", await makeThumb(file), "thumb.jpg")
  form.set("name", name)
  form.set("edited", String(edited))
  return call<Photo>(`/folders/${folderId}/photos`, {
    method: "POST",
    body: form,
  })
}

/** The stored photo as a File, to open it in the editor. */
export async function fetchPhoto(photo: Photo): Promise<File> {
  const response = await fetch(fileUrl(photo.id))
  if (!response.ok) throw new Error("Could not load that photo.")
  return new File([await response.blob()], photo.name, { type: photo.type })
}
