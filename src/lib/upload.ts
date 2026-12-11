import { toast } from "sonner"

import { readStamp } from "../../shared/marker.ts"
import { DuplicateError, storePhoto } from "./library"

export type AddResult = {
  added: number
  /** Pictures without Photo Editor's mark: not edited here. */
  foreign: number
  /** Pictures already saved, in Images or any folder. */
  duplicates: number
}

/**
 * Add pictures straight into a folder, or into Images when `folderId` is
 * null. Only pictures edited here are taken (they carry Photo Editor's
 * mark, like a download from the editor), and only ones not saved anywhere
 * yet; the server checks both again. `onEach` runs after every file.
 */
export async function addOurPictures(
  files: File[],
  folderId: number | null,
  onEach: () => void = () => {}
): Promise<AddResult> {
  const result: AddResult = { added: 0, foreign: 0, duplicates: 0 }
  for (const file of files) {
    try {
      if (!readStamp(new Uint8Array(await file.arrayBuffer()))) {
        result.foreign++
        continue
      }
      await storePhoto(folderId, file, file.name, true)
      result.added++
    } catch (error) {
      if (error instanceof DuplicateError) result.duplicates++
      else toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      onEach()
    }
  }
  return result
}

/** Tell what adding pictures did, one toast per kind of outcome. */
export function reportAdded({ added, foreign, duplicates }: AddResult) {
  if (added > 0)
    toast.success(added === 1 ? "Added 1 photo" : `Added ${added} photos`)
  if (foreign > 0)
    toast.error(
      foreign === 1
        ? "Not added: only pictures edited in Photo Editor can be added. Edit it first."
        : `${foreign} not added: only pictures edited in Photo Editor can be added.`
    )
  if (duplicates > 0)
    toast.error(
      duplicates === 1
        ? "Already saved: a picture is saved only once."
        : `${duplicates} were already saved: a picture is saved only once.`
    )
}

/**
 * Drag handlers that make an element take dropped files for itself, so a
 * drop there does not also open them in the editor (the window's handler).
 */
export function dropHandlers(
  onFiles: (files: File[]) => void,
  setOver: (over: boolean) => void
) {
  const hasFiles = (event: React.DragEvent) =>
    event.dataTransfer.types.includes("Files")
  return {
    onDragOver: (event: React.DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      event.stopPropagation()
      setOver(true)
    },
    onDragLeave: (event: React.DragEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node))
        setOver(false)
    },
    onDrop: (event: React.DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      event.stopPropagation()
      setOver(false)
      onFiles([...event.dataTransfer.files])
    },
  }
}
