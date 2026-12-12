/**
 * Accounts on the server (server/api.ts, /api/auth and /api/me). The types
 * mirror server/library.ts.
 */

/** Spots on screen for notifications or the profile photo. */
export const POSITIONS = [
  "top-left",
  "top-center",
  "top-right",
  "bottom-left",
  "bottom-center",
  "bottom-right",
] as const
export type Position = (typeof POSITIONS)[number]

/** Notifications and the profile photo each take a spot, never the same. */
export type Settings = { toastPosition: Position; avatarPosition: Position }

export type User = {
  id: number
  username: string
  displayName: string
  settings: Settings
  /** Changes whenever the profile photo does, or null when there is none. */
  avatar: number | null
  /** Changes whenever the cover photo does, or null when there is none. */
  cover: number | null
  createdAt: number
}

/** Fired on window when the server says this browser is not signed in. */
export const SIGNED_OUT = "photoeditor:signed-out"

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, init)
  if (!response.ok) {
    let message = `The server answered ${response.status}.`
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

export const authState = () => call<{ user: User | null }>("/auth")
export const logIn = (username: string, password: string) =>
  call<User>("/auth/login", json("POST", { username, password }))
export const logOut = () => call<void>("/auth/logout", { method: "POST" })

export const updateMe = (change: {
  displayName?: string
  settings?: Partial<Settings>
}) => call<User>("/me", json("PATCH", change))
export const clearAvatar = () => call<User>("/me/avatar", { method: "DELETE" })

/** The profile photo's address, or null; it changes when the photo does. */
export const avatarUrl = (user: User) =>
  user.avatar === null ? null : `/api/me/avatar?v=${user.avatar}`

export const clearCover = () => call<User>("/me/cover", { method: "DELETE" })

/** The cover photo's address, or null; it changes when the photo does. */
export const coverUrl = (user: User) =>
  user.cover === null || user.cover === undefined
    ? null
    : `/api/me/cover?v=${user.cover}`

/** Make an already cropped wide picture (AvatarCrop, cover) the cover photo. */
export const uploadCover = (picture: Blob) =>
  call<User>("/me/cover", {
    method: "PUT",
    headers: { "Content-Type": "image/jpeg" },
    body: picture,
  })

/** Make an already cropped square picture (AvatarCrop) the profile photo. */
export const uploadAvatar = (picture: Blob) =>
  call<User>("/me/avatar", {
    method: "PUT",
    headers: { "Content-Type": "image/jpeg" },
    body: picture,
  })
