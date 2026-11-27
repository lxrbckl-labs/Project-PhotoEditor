# Nightglow

A small browser photo editor: open one photo or a batch, crop, apply a random
"night glow" look, download PNGs. Everything runs in the browser. There is no
backend and photos never leave the device. `README.md` describes the features
and the file layout; this file is how to work on it and how to deploy it.

## State as of 2026-11-27

- **Local only.** The repo lives at `~/Documents/HiveDeck-Labs/Nightglow` on
  the MacBook. It has no GitHub remote and has never been pushed. Alex chose
  this; do not create a remote or push without his word.
- **Not deployed.** It has only ever run from the dev server on the MacBook.
- **The Docker image has never been built.** `Dockerfile`, `nginx.conf` and
  `compose.yaml` are written but untested: Docker Desktop on the MacBook would
  not start that day. The steps the Dockerfile runs (`pnpm install
  --frozen-lockfile`, `pnpm build`) pass locally. Expect to debug the nginx
  stage on the first real build.
- **Tuned on synthetic test images and Alex's own photos by eye**, through him
  reloading the page. Never tested on a phone or with a large real batch.

## Run it

```bash
pnpm install
pnpm dev --port 5199
```

The dev server listens on the local network (`server.host` in
`vite.config.ts`), so other devices on the same Wi-Fi reach it at
`http://Alexs-MacBook-Pro.local:5199`. The MacBook's IP is dynamic; use the
`.local` name.

Checks, all of which must pass before a commit:

```bash
pnpm test
pnpm typecheck
pnpm lint
pnpm build
```

## Deploy it (when Alex asks)

Deploying belongs on the Mac mini, behind Caddy, like every other stack. It
needs Alex's word, and so does pushing the repo anywhere.

1. **Get the code to the mini.** Either create a private repo (ask Alex which
   account; personal work defaults to `lxRbckl`) and clone it on the mini, or
   copy the folder over. There is no remote today.
2. **Build and start the container** from the project folder on the mini:

   ```bash
   docker compose up -d --build
   ```

   It serves on port 8080 as a non-root user. If 8080 is taken on the mini,
   change the left side of `ports` in `compose.yaml`.
3. **Check it locally on the mini** before touching Caddy: the page should
   load from `http://localhost:8080` and `/assets/*` should come back with a
   long cache header.
4. **Add a Caddy site** in `~/caddyfile` on the mini that reverse proxies a
   hostname to the container's port, following the pattern of the existing
   entries, then reload Caddy. Ask Alex for the hostname.
5. **Verify from a phone**: open a photo, shuffle, download. On iPhone the
   download goes to the Files app.

The app has no login and stores nothing, so it needs no secrets, volumes or
rate limits.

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
