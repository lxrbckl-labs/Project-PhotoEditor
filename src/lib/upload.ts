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
 * yet; the server checks both again.
 *
 * One notification stays up while it works ("Adding 3 of 10…") and turns
 * into the summary when it is done.
 */
export async function addOurPictures(
  files: File[],
  folderId: number | null,
  where: string
): Promise<AddResult> {
  const result: AddResult = { added: 0, foreign: 0, duplicates: 0 }
  const total = files.length
  const progress = toast.loading(
    total === 1
      ? `Adding 1 picture to ${where}…`
      : `Adding ${total} pictures to ${where}…`,
    { duration: Infinity }
  )
  let failed = 0
  for (const [index, file] of files.entries()) {
    if (total > 1)
      toast.loading(`Adding ${index + 1} of ${total} to ${where}…`, {
        id: progress,
        duration: Infinity,
      })
    try {
      if (!readStamp(new Uint8Array(await file.arrayBuffer()))) {
        result.foreign++
        continue
      }
      await storePhoto(folderId, file, file.name, true)
      result.added++
    } catch (error) {
      if (error instanceof DuplicateError) result.duplicates++
      else failed++
    }
  }
  reportAdded(result, where, failed, progress)
  return result
}

/** Turn the progress notification into what adding pictures did. */
function reportAdded(
  { added, foreign, duplicates }: AddResult,
  where: string,
  failed: number,
  id: string | number
) {
  const notes = [
    foreign > 0 &&
      `${foreign} not edited in Photo Editor (only edited pictures can be added)`,
    duplicates > 0 && `${duplicates} already saved (a picture is saved once)`,
    failed > 0 && `${failed} could not be saved`,
  ].filter(Boolean) as string[]
  const options = {
    id,
    duration: notes.length > 0 ? 8000 : 4000,
    description: notes.length > 0 ? notes.join(" · ") : undefined,
  }
  if (added > 0)
    toast.success(
      added === 1
        ? `Added 1 picture to ${where}`
        : `Added ${added} pictures to ${where}`,
      options
    )
  else toast.error(`Nothing added to ${where}`, options)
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
