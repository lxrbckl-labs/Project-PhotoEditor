import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, extname, join, resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

import { handleApi } from "./server/api.ts"
import { Lockout } from "./server/auth.ts"
import { backupScheduler } from "./server/backup.ts"
import { Library } from "./server/library.ts"

/**
 * Dev only: the photo library API at /api, kept in ./data/photoeditor.db
 * (or $DATA_DIR) and backed up into ./backup (or $BACKUP_DIRS). The
 * production server mounts the same handler.
 */
function libraryApi(): Plugin {
  return {
    name: "photoeditor-library-api",
    apply: "serve",
    configureServer(server) {
      const dataDir =
        process.env.DATA_DIR ?? resolve(import.meta.dirname, "data")
      const library = new Library(join(dataDir, "photoeditor.db"))
      // Backups are on in dev too: ./backup unless BACKUP_DIRS says otherwise.
      const backup = backupScheduler(
        library,
        (process.env.BACKUP_DIRS ?? resolve(import.meta.dirname, "backup"))
          .split(":")
          .filter(Boolean)
      )
      const lockout = new Lockout()
      server.httpServer?.on("close", () => {
        backup.flush()
        library.close()
      })
      server.middlewares.use("/api", (req, res) => {
        req.url = `/api${req.url ?? ""}`
        // Anyone may make an account on the dev server.
        void handleApi(library, req, res, backup.schedule, {
          signup: "open",
          lockout,
        })
      })
    },
  }
}

/**
 * Dev only: POST /__save?name=<file> writes the body into ~/Downloads.
 *
 * Safari on this Mac leaves every in-page download at "Zero KB — stopped",
 * so when the app runs from localhost it saves through the dev server instead.
 * Only loopback requests are accepted: the server also listens on the LAN.
 */
function saveToDownloads(): Plugin {
  const loopback = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"])
  const limit = 1024 * 1024 * 1024
  return {
    name: "nightglow-save-to-downloads",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__save", (req, res) => {
        if (
          req.method !== "POST" ||
          !loopback.has(req.socket.remoteAddress ?? "")
        ) {
          res.statusCode = 403
          res.end()
          return
        }
        const raw =
          new URL(req.url ?? "", "http://localhost").searchParams.get("name") ??
          ""
        const clean =
          basename(raw).replace(/[^\w.\- ]/g, "_") || "nightglow.png"
        const chunks: Buffer[] = []
        let size = 0
        req.on("data", (chunk: Buffer) => {
          size += chunk.length
          if (size > limit) req.destroy()
          else chunks.push(chunk)
        })
        req.on("end", () => {
          const dir = join(homedir(), "Downloads")
          mkdirSync(dir, { recursive: true })
          const ext = extname(clean)
          const stem = clean.slice(0, clean.length - ext.length)
          let path = join(dir, clean)
          for (let n = 2; existsSync(path); n++)
            path = join(dir, `${stem}-${n}${ext}`)
          writeFileSync(path, Buffer.concat(chunks))
          res.setHeader("Content-Type", "application/json")
          res.end(JSON.stringify({ path }))
        })
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), saveToDownloads(), libraryApi()],
  // Listen on the local network too, and accept the Mac's .local name.
  server: { host: true, allowedHosts: [".local"] },
  preview: { host: true, allowedHosts: [".local"] },
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
})
