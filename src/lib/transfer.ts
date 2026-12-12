import { toast } from "sonner"

import {
  createFolder,
  DuplicateError,
  FOLDER_COLORS,
  listAllPhotos,
  listFolders,
  setFolderColor,
  storePhoto,
  type Folder,
  type FolderColor,
  type Photo,
} from "./library"
import { readStamp } from "../../shared/marker.ts"
import { uniqueNames, unzip, zip, type ZipEntry } from "./zip"

/**
 * Export and import of a library as one zip file.
 *
 * The zip holds the pictures themselves, laid out the way they are filed
 * (Images/…, Folders/<name>/…), and manifest.json, which says what each
 * picture is: its name, its folder and the original it was made from (so a
 * picture brought back in is still recognised as already saved).
 *
 * Importing never makes a second copy: a folder with the same name as one of
 * yours is filled instead of made again, and a picture already saved (in any
 * folder, or in Images) is skipped, here and again on the server.
 */

export const MANIFEST = "manifest.json"
const IMAGES_DIR = "Images"
const FOLDERS_DIR = "Folders"

export type Manifest = {
  app: "Photo Editor"
  version: 1
  exportedAt: number
  folders: { name: string; color: FolderColor }[]
  photos: {
    /** Where the picture is inside the zip. */
    file: string
    name: string
    /** Its folder's name, or null for Images. */
    folder: string | null
    sourceHash: string
    createdAt: number
  }[]
}

/** A name that is safe as one part of a path inside the zip. */
function safePart(name: string, fallback: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = name.replace(/[/\\:*?"<>|\u0000-\u001f]/g, "-").trim()
  return cleaned === "" || cleaned === "." || cleaned === ".."
    ? fallback
    : cleaned
}

/** Same name, ignoring case and spaces at the ends: how folders are matched. */
export const sameName = (a: string, b: string) =>
  a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase()

/**
 * The zip's contents for your library: your folders and the pictures you
 * saved. Pictures you saved into someone else's album go under Images, since
 * that album is not yours to take along.
 */
export async function exportEntries(
  folders: Folder[],
  photos: Photo[],
  userId: number,
  file: (photo: Photo) => Promise<Blob>,
  onProgress: (done: number, total: number) => void = () => {},
  now = Date.now()
): Promise<{ entries: ZipEntry[]; manifest: Manifest }> {
  const mine = folders.filter((folder) => folder.mine)
  const dirs = uniqueNames(
    mine.map((folder) => safePart(folder.name, "Folder"))
  )
  const dirOf = new Map(mine.map((folder, index) => [folder.id, dirs[index]]))
  const nameOf = new Map(mine.map((folder) => [folder.id, folder.name]))

  // Oldest first, so an import saves them in the order they were saved.
  const own = photos
    .filter((photo) => photo.ownerId === userId)
    .sort((a, b) => a.createdAt - b.createdAt || a.id - b.id)

  // Each picture's path, unique within its directory.
  const dirFor = (photo: Photo) =>
    photo.folderId !== null && dirOf.has(photo.folderId)
      ? `${FOLDERS_DIR}/${dirOf.get(photo.folderId)}`
      : IMAGES_DIR
  const paths = uniqueNames(
    own.map((photo) => `${dirFor(photo)}/${safePart(photo.name, "photo")}`)
  )

  const manifest: Manifest = {
    app: "Photo Editor",
    version: 1,
    exportedAt: now,
    folders: mine.map((folder) => ({ name: folder.name, color: folder.color })),
    photos: own.map((photo, index) => ({
      file: paths[index],
      name: photo.name,
      folder:
        photo.folderId !== null ? (nameOf.get(photo.folderId) ?? null) : null,
      sourceHash: photo.sourceHash,
      createdAt: photo.createdAt,
    })),
  }

  const entries: ZipEntry[] = [
    {
      name: MANIFEST,
      data: new Blob([JSON.stringify(manifest, null, 2)], {
        type: "application/json",
      }),
    },
  ]
  for (const [index, photo] of own.entries()) {
    onProgress(index, own.length)
    entries.push({ name: paths[index], data: await file(photo) })
  }
  onProgress(own.length, own.length)
  return { entries, manifest }
}

export type ImportItem = {
  entry: ZipEntry
  name: string
  folder: string | null
  sourceHash?: string
}

export type ImportPlan = {
  /** Folders to make: none of yours has their name. */
  create: { name: string; color?: FolderColor }[]
  /** Folders the zip names that you already have, by name. */
  reuse: string[]
  items: ImportItem[]
  /** Pictures left out: not edited here (no Photo Editor mark). */
  foreign: number
}

const IMAGE_FILE = /\.(png|jpe?g|webp|gif|heic|avif)$/i

/**
 * What importing these zip entries would do, given your folders. Uses the
 * manifest when there is one; without it (a zip put together by hand) the
 * paths say where pictures go: Folders/<name>/… into that folder, anything
 * else into Images.
 */
export async function planImport(
  entries: ZipEntry[],
  folders: Folder[],
  /** Whether a picture was edited here; others are left out, as is a folder only they would fill. */
  isOurs: (data: Blob) => Promise<boolean> = async () => true
): Promise<ImportPlan> {
  const byName = new Map(entries.map((entry) => [entry.name, entry]))
  const manifestEntry = byName.get(MANIFEST)
  let manifest: Manifest | null = null
  if (manifestEntry) {
    try {
      const parsed = JSON.parse(await manifestEntry.data.text()) as Manifest
      if (parsed?.app === "Photo Editor" && Array.isArray(parsed.photos))
        manifest = parsed
    } catch {
      // Not ours after all: fall back to the paths.
    }
  }

  const items: ImportItem[] = []
  let foreign = 0
  const wanted: { name: string; color?: FolderColor }[] = []
  const want = (name: string, color?: FolderColor) => {
    if (!wanted.some((each) => sameName(each.name, name)))
      wanted.push({ name: name.trim(), color })
  }

  if (manifest) {
    for (const folder of manifest.folders ?? [])
      if (typeof folder?.name === "string" && folder.name.trim())
        want(
          folder.name,
          folder.color in FOLDER_COLORS ? folder.color : undefined
        )
    for (const photo of manifest.photos) {
      const entry = byName.get(photo.file)
      if (!entry) continue
      const folder =
        typeof photo.folder === "string" && photo.folder.trim()
          ? photo.folder.trim()
          : null
      if (!(await isOurs(entry.data))) {
        foreign++
        continue
      }
      if (folder) want(folder)
      items.push({
        entry,
        name: photo.name || photo.file.split("/").pop()!,
        folder,
        sourceHash: photo.sourceHash,
      })
    }
  } else {
    for (const entry of entries) {
      if (!IMAGE_FILE.test(entry.name)) continue
      const parts = entry.name.split("/")
      // A zip of the export's own layout, or of a folder that holds it.
      const at = parts.indexOf(FOLDERS_DIR)
      const folder = at >= 0 && parts.length - at >= 3 ? parts[at + 1] : null
      if (!(await isOurs(entry.data))) {
        foreign++
        continue
      }
      if (folder) want(folder)
      items.push({ entry, name: parts[parts.length - 1], folder })
    }
  }

  const mine = folders.filter((folder) => folder.mine)
  const reuse: string[] = []
  const create: ImportPlan["create"] = []
  for (const folder of wanted) {
    if (mine.some((each) => sameName(each.name, folder.name)))
      reuse.push(folder.name)
    else create.push(folder)
  }
  return { create, reuse, items, foreign }
}

export type ImportResult = {
  added: number
  /** Already saved, in Images or any folder: skipped. */
  duplicates: number
  /** Not edited here (no Photo Editor mark): refused. */
  foreign: number
  failed: number
  foldersMade: number
  foldersMatched: number
}

/** Bring a zip from Export back in, folders and all, without copies. */
export async function importLibrary(
  archive: Blob,
  onProgress: (done: number, total: number) => void = () => {}
): Promise<ImportResult> {
  const entries = await unzip(archive)
  const folders = await listFolders()
  const plan = await planImport(entries, folders, async (data) =>
    Boolean(readStamp(new Uint8Array(await data.arrayBuffer())))
  )

  const idOf = new Map<string, number>()
  for (const folder of folders)
    if (folder.mine && !idOf.has(folder.name.trim().toLocaleLowerCase()))
      idOf.set(folder.name.trim().toLocaleLowerCase(), folder.id)
  for (const folder of plan.create) {
    const made = await createFolder(folder.name)
    if (folder.color && folder.color !== made.color)
      await setFolderColor(made.id, folder.color)
    idOf.set(folder.name.toLocaleLowerCase(), made.id)
  }

  const result: ImportResult = {
    added: 0,
    duplicates: 0,
    foreign: plan.foreign,
    failed: 0,
    foldersMade: plan.create.length,
    foldersMatched: plan.reuse.length,
  }
  for (const [index, item] of plan.items.entries()) {
    onProgress(index, plan.items.length)
    const folderId =
      item.folder === null
        ? null
        : (idOf.get(item.folder.toLocaleLowerCase()) ?? null)
    try {
      await storePhoto(
        folderId,
        item.entry.data,
        item.name,
        true,
        undefined,
        item.sourceHash
      )
      result.added++
    } catch (error) {
      if (error instanceof DuplicateError) result.duplicates++
      else if (
        error instanceof Error &&
        /edited in Photo Editor/.test(error.message)
      )
        result.foreign++
      else result.failed++
    }
  }
  onProgress(plan.items.length, plan.items.length)
  return result
}

/** Your library as one zip: download it. */
export async function exportLibrary(
  userId: number,
  onProgress: (done: number, total: number) => void = () => {}
): Promise<{ archive: Blob; photos: number; folders: number }> {
  const [folders, photos] = await Promise.all([listFolders(), listAllPhotos()])
  const { entries, manifest } = await exportEntries(
    folders,
    photos,
    userId,
    async (photo) => {
      const response = await fetch(`/api/photos/${photo.id}/file`)
      if (!response.ok) throw new Error(`Could not read “${photo.name}”.`)
      return await response.blob()
    },
    onProgress
  )
  return {
    archive: await zip(entries),
    photos: manifest.photos.length,
    folders: manifest.folders.length,
  }
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`

/** Run an export with one notification that turns into its summary. */
export async function runExport(
  userId: number,
  save: (archive: Blob, name: string) => Promise<void>
) {
  const id = toast.loading("Exporting your library…", { duration: Infinity })
  try {
    const { archive, photos, folders } = await exportLibrary(
      userId,
      (done, total) =>
        total > 0 &&
        toast.loading(`Exporting ${Math.min(done + 1, total)} of ${total}…`, {
          id,
          duration: Infinity,
        })
    )
    const day = new Date().toISOString().slice(0, 10)
    await save(archive, `photo-editor-${day}.zip`)
    toast.success("Exported your library", {
      id,
      duration: 5000,
      description: `${plural(photos, "picture")} · ${plural(folders, "folder")}`,
    })
  } catch (error) {
    toast.error("Could not export", {
      id,
      duration: 8000,
      description: error instanceof Error ? error.message : String(error),
    })
  }
}

/** Run an import with one notification that turns into its summary. */
export async function runImport(archive: Blob): Promise<ImportResult | null> {
  const id = toast.loading("Reading the zip…", { duration: Infinity })
  try {
    const result = await importLibrary(
      archive,
      (done, total) =>
        total > 0 &&
        toast.loading(`Importing ${Math.min(done + 1, total)} of ${total}…`, {
          id,
          duration: Infinity,
        })
    )
    const notes = [
      result.foldersMade > 0 && `${plural(result.foldersMade, "new folder")}`,
      result.foldersMatched > 0 &&
        `${plural(result.foldersMatched, "folder")} already here, filled in`,
      result.duplicates > 0 &&
        `${plural(result.duplicates, "picture")} already saved, skipped`,
      result.foreign > 0 &&
        `${plural(result.foreign, "picture")} not edited here, skipped`,
      result.failed > 0 &&
        `${plural(result.failed, "picture")} could not be saved`,
    ].filter(Boolean) as string[]
    const options = {
      id,
      duration: 8000,
      description: notes.length > 0 ? notes.join(" · ") : undefined,
    }
    if (result.added > 0)
      toast.success(`Imported ${plural(result.added, "picture")}`, options)
    else if (result.foldersMade > 0)
      toast.success("Imported your folders", options)
    else toast.info("Nothing new to import", options)
    return result
  } catch (error) {
    toast.error("Could not import", {
      id,
      duration: 8000,
      description: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}
