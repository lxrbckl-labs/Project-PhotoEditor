# Project-PhotoEditor

A small browser photo editor: open one photo or a batch, crop, apply a random
"night glow" look, download, or save into folders for upcoming posts. Editing
runs in the browser; only photos saved to a folder go to the server. `README.md` describes the features
and the file layout; this file is how to work on it and how to deploy it.
It was called Nightglow until 2026-12-11; the look keeps that name (export
files end in `-nightglow`, and the browser storage keys still say
`nightglow` so saved sessions survive).

Where it is headed: a one-click photo edit tool for Instagram and Facebook,
with more looks than the night glow.

## State as of 2026-12-11

- **Repo:** `lxrbckl-labs/Project-PhotoEditor`, public. Local checkout on the
  MacBook at `~/Documents/HiveDeck-Labs/Project-PhotoEditor`.
- **Image:** `lxrbckl/project-photoeditor:main` on Docker Hub, built by the
  shared workflow (see Publish below). Built and smoke-tested locally
  (read-only, no capabilities) on 2026-12-11, first published the same night.
- **Deployed 2026-12-11** on the Mac mini at **https://photoeditor.lxrbckl.com**:
  clone in `~/lxrbckl-dev/Project-PhotoEditor` (on the mini, reached from away
  over Tailscale as `alexarbuckle@100.97.149.14`), `.env` there sets
  `PHOTOEDITOR_PORT=8095`, `PHOTOEDITOR_DATA=/Volumes/NVME2/photoeditor` and
  `PHOTOEDITOR_BACKUP=/Volumes/NVME1/photoeditor-backups` (one per NVMe), Caddy site block in `~/caddyfile` proxies to
  `127.0.0.1:8095`. Watchtower (all containers, 300 s poll, cleanup on) rolls
  it after each `publish` build. DNS is an A record at Bluehost to the home IP,
  like the other `lxrbckl.com` subdomains.
- **Safari on the MacBook could not finish any download on 2026-12-11**, from
  any site, not just this app (a plain 185-byte file from a local server
  stalled at "Zero KB, stopped" too). That is a Safari problem on that Mac,
  not the app's. To work around it on the dev server, saving from
  `localhost` posts the file to the Vite server, which writes it into
  `~/Downloads` (`saveToDownloads` in `vite.config.ts`, loopback only). The
  built site always uses a normal browser download.

## Run it

```bash
pnpm install
pnpm dev --port 5199
```

The dev server also listens on the local network (`server.host` in
`vite.config.ts`), so a phone on the same Wi-Fi reaches it at the Mac's
`.local` name on port 5199.

Checks, all of which must pass before a commit:

```bash
pnpm test
pnpm typecheck
pnpm lint
pnpm build
```

## Publish (Alex's call, per release)

Pushing to `main` runs `.github/workflows/dockerhub-build-push.yml`, which
calls `lxrbckl-labs/.github/.github/workflows/dockerhub-build-push.yml@main`.
That shared workflow **only builds when the head commit message starts with
`publish`**; any other push reports `skipped` and ships nothing. Releasing is
an explicit act on Alex's word:

```bash
git commit --allow-empty -m "publish" && git push
```

It builds arm64 natively and pushes `:main` and `:<sha>`. Never author a
`publish` commit without Alex saying so. The Docker Hub credentials come from
the org secrets via `secrets: inherit`.

## Deploy on the mini (when Alex asks)

1. Clone the repo on the mini.
2. Pick a free host port and start it from the clone:

   ```bash
   PHOTOEDITOR_PORT=<port> docker compose pull
   PHOTOEDITOR_PORT=<port> docker compose up -d
   ```

   It binds `127.0.0.1` only, read-only, all capabilities dropped. The
   `com.centurylinklabs.watchtower.enable=true` label is set in case the
   mini's Watchtower runs with label scoping.
3. Check `curl -I http://127.0.0.1:<port>/` and that `/assets/*` comes back
   with a long cache header.
4. Add a Caddy site in `~/caddyfile` that reverse proxies a hostname (ask
   Alex which) to `127.0.0.1:<port>`, following the existing entries; run
   `caddy validate`, then reload.
5. Verify from a phone: open a photo, shuffle, download. On iPhone the
   download goes to the Files app.

Since the library (2026-12-11) it needs its two folders (`PHOTOEDITOR_DATA`,
`PHOTOEDITOR_BACKUP` in `.env`, one per NVMe) before the container starts:
an image with the library run in the old container config (read-only, no
volumes) cannot open its database. It has accounts, so the Caddy site gets a
`rate_limit` on `POST /api/auth/login` (Harah's guardrail, on Alex's word).

## Accounts

There is no sign-up and no password reset in the app, by Alex's choice
("accounts will be created manually"). `pnpm users list | add <username>
[display name] | password <username>` works on the library in `DATA_DIR`
(default `./data`); a new random password goes only to `data/accounts.txt`
(0600, gitignored) and is never printed. The first account made takes any
folders and photos that belong to no one. Sign-in locks out a username or an
address for 15 minutes after 5 wrong passwords. Settings has the profile and
cover photos, where notifications and the profile photo sit, and Export /
Import of the library as a zip (no duplicate folders or pictures).

**Share links** (added 2026-12-15) are the one thing reachable without
signing in. The owner of a picture makes a link in the photo viewer
(Share); `/s/<token>` then shows that one picture to anyone, through
`/api/public/<token>` and `/api/public/<token>/image`, which run before the
sign-in check in `server/api.ts`. Tokens are 32 random URL-safe characters in
the `photo_links` table, one per photo; Cancel link deletes the row, and
deleting the photo deletes it too. The image is sent `no-store`, so a
cancelled link stops at once.

## The library (Images and folders)

Added 2026-12-11. The home screen shows **Images** (every saved picture,
newest first) above **Folders** (drag to order, tap a folder to open it,
everything about a folder is managed inside it). The editor's **Save** puts
a picture in Images; its dropdown picks a folder or makes one.

- `server/library.ts` is the store: one SQLite file (`node:sqlite`, no
  packages) holding folders and photos, each photo's bytes and a 400 px
  thumbnail as blobs. A photo's folder may be null (only in Images);
  deleting a folder sends its photos back to Images. `server/api.ts` is the
  `/api` routes (listed at its top); `server/main.ts` is the production
  server (static `dist/` plus `/api`). Node runs these `.ts` files directly,
  so keep them to erasable syntax with `.ts` import paths.
- **Only our own edits, each once.** Every picture exported with a look
  carries Photo Editor's mark (`shared/marker.ts`: a JPEG comment or PNG
  `tEXt` chunk with JSON). The API refuses unmarked pictures (422) and any
  picture already saved, by the SHA-256 of its bytes or of its original
  (409). The editor refuses to open a marked picture, one already saved, or
  one already open. The mark keeps raw photos out; it is not tamper proof
  (the browser does the edit), and sites like Instagram strip it.
- The dev server mounts the same API (`libraryApi` in `vite.config.ts`) with
  the library in `./data/photoeditor.db` and backups in `./backup` (both
  gitignored). It listens on the LAN, so the API is reachable from the LAN.
- **Per account.** Every folder and photo belongs to a person; albums can
  be shared with other accounts (members add photos; only the owner renames,
  recolours, shares or deletes the album).

### Crash safety and restoring

- The library runs in WAL mode with `synchronous = FULL`: a save the app
  confirmed is on disk. On start it runs `PRAGMA quick_check` and refuses to
  open a damaged file (restore instead of writing into it). Before upgrading
  an older library it writes `photoeditor-before-upgrade-<ms>.db` beside it.
- Backups (`server/backup.ts`), into each folder in `BACKUP_DIRS`, 30 s after
  the last change and on shutdown: `photoeditor.db` is the latest copy;
  `snapshots/photoeditor-<UTC time>.db` are restore points, at most one an
  hour, all kept for two days, then the last of each day for a month. Every
  copy is made with `VACUUM INTO` and checked before it replaces anything.
  In compose, `PHOTOEDITOR_DATA` and `PHOTOEDITOR_BACKUP` are the two host
  folders; on the mini, put one on each NVMe.
- **To restore:** stop the server (dev: stop `pnpm dev`; mini: `docker
  compose stop`), move `photoeditor.db`, `photoeditor.db-wal` and
  `photoeditor.db-shm` out of the data folder (keep them until the restore
  is confirmed), copy the chosen backup in as `photoeditor.db`, start again.

## How the look works

A "look" is one random roll of five layers: adjust, bloom, halation, grain,
specks. Each value is picked from a range in `RANGES` in `src/lib/look.ts`.
**Almost every "make it more / less X" request is a one-line change to a range
there**, not a shader change. `src/lib/look.test.ts` checks every roll stays in
range, so new keys added to `RANGES` are covered automatically.

What Alex has asked for so far, so the direction is clear:

| Value | Now | History |
| --- | --- | --- |
| `contrast`, `saturation` | 1.03–1.09, 1.0–1.075 | Started at 1.1–1.3 and 1.0–1.25. Cut twice (40%, then 50%). He wants colour close to untouched. |
| `bloomIntensity` | 0.35–0.65 | Halved. Bloom was washing his skin out ("makes me look super white"). |
| `exposure` | -0.62 to -0.42 | Darkened 20% on request. |
| `speckDensity` | 0.00066–0.00174 | Up and down several times. Rare. |
| `speckStrength`, `speckPeak` | 0.024–0.048, 0.144–0.24 | Most specks sit at grain level; a few reach the peak. He wants them faint. |

The specks are his own idea, not part of the reference look: scattered grain
cells in colours that fall between the plain rainbow ones (amber, lime, mint,
azure, violet, rose), tinted toward white by a random amount, with strength
skewed so most are faint.

If skin still washes out, the next lever is raising `bloomThreshold` so bloom
only catches real lights, not lowering intensity further.

## How the code is put together

- `src/lib/renderer.ts` is the WebGL 2 renderer. The glow is two small blurred
  buffers computed from the whole photo at a fixed size, so the preview and
  the full resolution export match. Only the last pass runs at output size.
  Every texture has v = 0 at the top of the photo.
- `src/lib/crop.ts` is pure crop maths in image pixels, fully unit tested.
- `src/lib/items.ts` is the batch. Only the photo being edited is held at full
  size; the others are decoded again when selected or exported.
- `src/lib/zip.ts` is our own store-only zip writer. Alex asked for our own
  editing code, so do not swap these for libraries without asking.
- UI is shadcn/ui (`src/components/ui/`), dark theme only.
- The **Video tab** (added 2026-12-20; Photos | Video switch at the top) is
  `src/components/video-studio.tsx` on `src/lib/compilation.ts` (canvas
  player plus MediaRecorder download, MP4 where the browser can) and
  `src/lib/video.ts` (timeline maths, YouTube link parsing, unit tested).
  Clips live only in the page (not saved). A YouTube link is a soundtrack
  played in YouTube's own corner player, kept in step with the video, and is
  never in the downloaded file. While a video clip is on screen it drives the
  clock; the clock waits for a stalled clip instead of forcing seeks, and
  YouTube is pulled back only past 1 s of drift: eager re-syncing is what
  made playback stop and start.

## Gotchas

- **Reload after editing `renderer.ts` or `look.ts`.** Hot reload keeps the old
  renderer instance alive, so the change does not show until a full reload.
- **Do not remove the `cn` package.** `src/lib/utils.ts` re-exports from it.
- **`pnpm typecheck` runs `tsc -b`.** Plain `tsc --noEmit` checks nothing here
  because the root tsconfig only holds references.
- **The Claude desktop preview launcher cannot start this dev server**: macOS
  blocks it from `~/Documents`. Start the server from a normal shell and point
  the browser at it.
- **Testing in a browser without a real photo**: draw a test image on a canvas,
  wrap it in a `File`, set it on `[data-testid=file-input]` and dispatch
  `change`. To inspect an export, replace `URL.createObjectURL` to capture the
  blob. Automated mouse drags are unreliable on the crop box; dispatch
  `PointerEvent`s on the `[data-handle]` elements.
