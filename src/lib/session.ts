import type { Item } from "./items"

/**
 * The open batch, kept in this browser's IndexedDB so a refresh does not lose
 * it. Photos and their edits stay on the device, like everything else here,
 * and are forgotten a day after the last change.
 */

/** How long a saved batch is kept after its last change. */
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000

const DB_NAME = "nightglow"
const STORE = "session"
const KEY = "current"

/** One photo as stored: everything but its id and thumbnail, which are rebuilt. */
export type StoredItem = Omit<Item, "id" | "thumb" | "scale"> & {
  /** Missing in sessions saved before pictures could shrink. */
  scale?: number
}

export type StoredSession = {
  savedAt: number
  items: StoredItem[]
  /** Index of the selected photo in `items`. */
  selected: number
  applyAll: boolean
}

/** True while a session saved at `savedAt` should still be restored. */
export function isFresh(savedAt: number, now = Date.now()): boolean {
  return (
    Number.isFinite(savedAt) && now - savedAt < SESSION_TTL_MS && savedAt <= now
  )
}

/** The stored form of a batch. */
export function toStored(
  items: Item[],
  selectedId: number | null,
  applyAll: boolean,
  now = Date.now()
): StoredSession {
  return {
    savedAt: now,
    items: items.map((item) => ({
      name: item.name,
      file: item.file,
      size: item.size,
      look: item.look,
      enabled: item.enabled,
      ratioKey: item.ratioKey,
      crop: item.crop,
      scale: item.scale,
      sourceHash: item.sourceHash,
    })),
    selected: Math.max(
      0,
      items.findIndex((item) => item.id === selectedId)
    ),
    applyAll,
  }
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function run<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await open()
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode)
      const request = action(transaction.objectStore(STORE))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    db.close()
  }
}

/** The saved batch, or null if there is none or it is over a day old. */
export async function loadSession(): Promise<StoredSession | null> {
  const session = (await run("readonly", (store) => store.get(KEY))) as
    StoredSession | undefined
  if (!session || session.items.length === 0) return null
  if (!isFresh(session.savedAt)) {
    await clearSession()
    return null
  }
  return session
}

/** Save the batch, or forget it when the batch is empty. */
export async function saveSession(session: StoredSession): Promise<void> {
  if (session.items.length === 0) return clearSession()
  await run("readwrite", (store) => store.put(session, KEY))
}

export async function clearSession(): Promise<void> {
  await run("readwrite", (store) => store.delete(KEY))
}
