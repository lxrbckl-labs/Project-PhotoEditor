import { readFile, stat } from "node:fs/promises"
import { createServer } from "node:http"
import { extname, join, normalize, resolve, sep } from "node:path"

import { handleApi, type ApiOptions } from "./api.ts"
import { Lockout } from "./auth.ts"
import { backupScheduler } from "./backup.ts"
import { Library } from "./library.ts"

/**
 * The production server: the built site from `dist/` plus the library API.
 *
 *   PORT         port to listen on (default 8080)
 *   DATA_DIR     where photoeditor.db lives (default /data)
 *   BACKUP_DIRS  colon separated folders that each get the latest copy of
 *                the library a short while after every change, plus
 *                hourly restore points (server/backup.ts)
 *   DIST_DIR     the built site (default ./dist)
 *   SIGNUP       "open" lets anyone make an account; by default only the
 *                first account can be made, then sign-up closes
 */

const port = Number(process.env.PORT ?? 8080)
const dataDir = process.env.DATA_DIR ?? "/data"
const distDir = resolve(process.env.DIST_DIR ?? "dist")
const backupDirs = (process.env.BACKUP_DIRS ?? "")
  .split(":")
  .map((dir) => dir.trim())
  .filter(Boolean)

const library = new Library(join(dataDir, "photoeditor.db"))
const backup = backupScheduler(library, backupDirs)
// Copy whatever is there on start, so a fresh backup folder fills at once.
backup.schedule()

const api: ApiOptions = {
  signup: process.env.SIGNUP === "open" ? "open" : "first-only",
  lockout: new Lockout(),
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
}

async function serveFile(
  path: string,
  res: import("node:http").ServerResponse
) {
  const body = await readFile(path)
  res.setHeader(
    "Content-Type",
    TYPES[extname(path)] ?? "application/octet-stream"
  )
  res.setHeader("X-Content-Type-Options", "nosniff")
  res.end(body)
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost")
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
    void handleApi(library, req, res, backup.schedule, api)
    return
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405
    res.end()
    return
  }
  void (async () => {
    const path = normalize(join(distDir, decodeURIComponent(url.pathname)))
    const inside = path === distDir || path.startsWith(distDir + sep)
    try {
      if (inside && (await stat(path)).isFile()) {
        // Built files carry a hash in their name, so they can be cached for good.
        res.setHeader(
          "Cache-Control",
          url.pathname.startsWith("/assets/")
            ? "public, max-age=31536000, immutable"
            : "no-cache"
        )
        return await serveFile(path, res)
      }
    } catch {
      // Not a file: fall back to the app below.
    }
    res.setHeader("Cache-Control", "no-cache")
    await serveFile(join(distDir, "index.html"), res)
  })().catch(() => {
    res.statusCode = 500
    res.end()
  })
})

server.listen(port, () => {
  console.log(
    `Photo Editor on :${port}, library in ${dataDir}` +
      (backupDirs.length ? `, backed up to ${backupDirs.join(", ")}` : "")
  )
})

const stop = () => {
  server.close()
  backup.flush()
  library.close()
  process.exit(0)
}
process.on("SIGTERM", stop)
process.on("SIGINT", stop)
