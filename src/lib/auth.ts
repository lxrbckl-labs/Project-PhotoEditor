/**
 * Accounts on the server (server/api.ts, /api/auth and /api/me). The types
 * mirror server/library.ts.
 */

export const TOAST_POSITIONS = [
  "top-left",
  "top-center",
  "top-right",
  "bottom-left",
  "bottom-center",
  "bottom-right",
] as const
export type ToastPosition = (typeof TOAST_POSITIONS)[number]

export type Settings = { toastPosition: ToastPosition }

export type User = {
  id: number
  username: string
  displayName: string
  settings: Settings
  /** Changes whenever the profile photo does, or null when there is none. */
  avatar: number | null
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

export const authState = () =>
  call<{ user: User | null; canSignUp: boolean }>("/auth")
export const signUp = (username: string, password: string) =>
  call<User>("/auth/signup", json("POST", { username, password }))
export const logIn = (username: string, password: string) =>
  call<User>("/auth/login", json("POST", { username, password }))
export const logOut = () => call<void>("/auth/logout", { method: "POST" })

export const updateMe = (change: {
  displayName?: string
  settings?: Partial<Settings>
}) => call<User>("/me", json("PATCH", change))
export const changePassword = (current: string, next: string) =>
  call<void>("/me/password", json("PUT", { current, next }))
export const clearAvatar = () => call<User>("/me/avatar", { method: "DELETE" })

/** The profile photo's address, or null; it changes when the photo does. */
export const avatarUrl = (user: User) =>
  user.avatar === null ? null : `/api/me/avatar?v=${user.avatar}`

/** Longest side of a stored profile photo, in pixels. */
const AVATAR_SIDE = 256

/** Crop a picture to a centred square, shrink it, and make it the profile photo. */
export async function uploadAvatar(file: Blob): Promise<User> {
  const bitmap = await createImageBitmap(file, {
    imageOrientation: "from-image",
  })
  try {
    const side = Math.min(bitmap.width, bitmap.height)
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = Math.min(AVATAR_SIDE, side)
    const context = canvas.getContext("2d")
    if (!context) throw new Error("Could not read that picture.")
    context.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      canvas.width,
      canvas.height
    )
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.88)
    )
    if (!blob) throw new Error("Could not read that picture.")
    return call<User>("/me/avatar", {
      method: "PUT",
      headers: { "Content-Type": "image/jpeg" },
      body: blob,
    })
  } finally {
    bitmap.close()
  }
}
