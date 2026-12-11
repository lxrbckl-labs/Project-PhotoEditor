import {
  createHash,
  randomBytes,
  scrypt,
  timingSafeEqual,
  type ScryptOptions,
} from "node:crypto"
import type { IncomingMessage } from "node:http"

/**
 * Passwords, session cookies and the sign-in lockout.
 *
 * Passwords are stored as scrypt hashes with a random salt. A session is a
 * random secret in an HttpOnly cookie; the library keeps only its SHA-256,
 * so a copy of the database cannot be used to sign in. Repeated wrong
 * passwords lock that username, and that address, out for a while.
 */

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }
const KEY_LENGTH = 64

function derive(password: string, salt: Buffer, options: ScryptOptions) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, KEY_LENGTH, options, (error, key) =>
      error ? reject(error) : resolve(key)
    )
  )
}

/** A password's stored form: scrypt$N$r$p$salt$hash, in base64. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await derive(password, salt, SCRYPT)
  return [
    "scrypt",
    SCRYPT.N,
    SCRYPT.r,
    SCRYPT.p,
    salt.toString("base64"),
    key.toString("base64"),
  ].join("$")
}

/** True when `password` matches the stored form, compared in constant time. */
export async function checkPassword(
  password: string,
  stored: string
): Promise<boolean> {
  const [kind, n, r, p, salt, hash] = stored.split("$")
  if (kind !== "scrypt" || !salt || !hash) return false
  const expected = Buffer.from(hash, "base64")
  const key = await derive(password, Buffer.from(salt, "base64"), {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: SCRYPT.maxmem,
  })
  return key.length === expected.length && timingSafeEqual(key, expected)
}

/** Shortest password accepted. */
export const MIN_PASSWORD = 8

/** A username: 3 to 32 letters, digits, dots, dashes or underscores. */
export function cleanUsername(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const name = raw.trim()
  return /^[A-Za-z0-9._-]{3,32}$/.test(name) ? name : null
}

// ---- Sessions -------------------------------------------------------

export const COOKIE = "pe_session"
/** How long a sign-in lasts. */
export const SESSION_DAYS = 30

/** A new session: the secret for the cookie and the hash to store. */
export function newSession(): { secret: string; token: string } {
  const secret = randomBytes(32).toString("base64url")
  return { secret, token: tokenFor(secret) }
}

/** What the library stores for a cookie's secret. */
export function tokenFor(secret: string): string {
  return createHash("sha256").update(secret).digest("hex")
}

/** The session secret in a request's cookies, if any. */
export function sessionSecret(req: IncomingMessage): string | null {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=")
    if (name === COOKIE) return decodeURIComponent(value.join("="))
  }
  return null
}

/** True when the request came over https (directly or through Caddy). */
function secure(req: IncomingMessage): boolean {
  return (
    req.headers["x-forwarded-proto"] === "https" ||
    ("encrypted" in req.socket && Boolean(req.socket.encrypted))
  )
}

/** The Set-Cookie value that signs a browser in, or (null) out. */
export function sessionCookie(
  req: IncomingMessage,
  secret: string | null
): string {
  const parts = [
    `${COOKIE}=${secret ?? ""}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${secret ? SESSION_DAYS * 24 * 60 * 60 : 0}`,
  ]
  if (secure(req)) parts.push("Secure")
  return parts.join("; ")
}

/**
 * True when a request that changes something comes from this site. With
 * SameSite cookies this is a second lock against other sites posting here.
 */
export function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin
  if (!origin) return true
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}

// ---- Lockout --------------------------------------------------------

/** Wrong passwords allowed in the window before a lockout. */
export const MAX_FAILURES = 5
export const FAILURE_WINDOW_MS = 15 * 60 * 1000
export const LOCKOUT_MS = 15 * 60 * 1000

/**
 * Counts wrong passwords per key (a username, an address) and locks a key
 * out for LOCKOUT_MS after MAX_FAILURES within FAILURE_WINDOW_MS. Kept in
 * memory: a restart clears it, which is fine for one small server.
 */
export class Lockout {
  private readonly failures = new Map<string, number[]>()
  private readonly lockedUntil = new Map<string, number>()

  /** Milliseconds until `key` may try again, or 0. */
  wait(key: string, now = Date.now()): number {
    const until = this.lockedUntil.get(key) ?? 0
    if (until <= now) {
      this.lockedUntil.delete(key)
      return 0
    }
    return until - now
  }

  fail(key: string, now = Date.now()) {
    const recent = (this.failures.get(key) ?? []).filter(
      (time) => now - time < FAILURE_WINDOW_MS
    )
    recent.push(now)
    if (recent.length >= MAX_FAILURES) {
      this.lockedUntil.set(key, now + LOCKOUT_MS)
      this.failures.delete(key)
    } else this.failures.set(key, recent)
  }

  succeed(key: string) {
    this.failures.delete(key)
  }
}
