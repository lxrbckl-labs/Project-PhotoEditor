# Project-PhotoEditor

A small photo editor that runs in the browser: one click gives a photo a look,
ready for Instagram or Facebook. Drop one photo or many, crop, give them a
night glow, download. Photos never leave the device: there is no server side,
only static files.

## What it does

- **Open** one photo or a whole batch by dropping them on the window, pasting,
  or choosing files. A strip of thumbnails picks which one you are editing.
- **Crop** freely, or lock the shape to 1:1, 4:5 or 16:9.
- **Night glow** is on by default. Every photo gets its own random variation,
  and **Shuffle** rolls another one.
- **Download** saves the current crop at full resolution.
- **Quality** sets how big the saved file is. 100% is a lossless PNG; lower
  saves a JPEG at that quality, smaller the further down you go. The size the
  file will be shows next to the slider, and the setting is remembered.
- **Apply to all** makes the crop shape, the Night glow switch and Shuffle act
  on every photo at once. Each photo still gets its own random roll.
- **Download all** saves every photo, at the same Quality, inside one zip file.
- **Survives a refresh.** The open photos and their edits are kept in this
  browser's storage (IndexedDB) and come back after a refresh or a closed tab,
  for a day after the last change. They still never leave the device.

## The night glow look

Five layers, the first four modelled on the look of the same name in React Bits' Texture Lab
(written from scratch, not copied):

1. **Adjust**: slightly darker, more contrast, a little more saturation.
2. **Bloom**: bright areas bleed soft light.
3. **Halation**: a red to orange fringe around highlights, as on film.
4. **Grain**: film noise.
5. **Specks**: a few scattered pixels in pure rainbow colours, as if charged
   particles had struck the sensor. This one is our own addition.

A roll picks each value from a range in `src/lib/look.ts`. Widen or narrow the
ranges there to change how far a shuffle can stray.

## Layout

| Path | What it is |
| --- | --- |
| `src/lib/look.ts` | The look's values, their ranges, and the random roll |
| `src/lib/renderer.ts` | WebGL 2 renderer: shaders, preview and PNG/JPEG export |
| `src/lib/session.ts` | Keeping the open batch for a day across refreshes (IndexedDB) |
| `src/lib/format.ts` | The Quality slider: PNG at 100%, JPEG below |
| `src/lib/crop.ts` | Crop maths in image pixels (no DOM) |
| `src/lib/image.ts` | Decoding a photo and downloading the result |
| `src/lib/items.ts` | The batch: one entry per photo, and export of all of them |
| `src/lib/zip.ts` | A small zip writer (stored, no compression) |
| `src/components/editor.tsx` | The editor screen and its toolbar |
| `src/components/crop-overlay.tsx` | The draggable crop box |
| `src/components/filmstrip.tsx` | The thumbnail strip |
| `src/components/dropzone.tsx` | The empty state |
| `src/components/ui/` | shadcn/ui components |

## Develop

```bash
pnpm install
pnpm dev
```

Checks: `pnpm test`, `pnpm typecheck`, `pnpm lint`.

## Run in Docker

The image is published to Docker Hub as `lxrbckl/project-photoeditor:main`.

```bash
docker compose pull && docker compose up -d     # the published image
docker compose up -d --build                    # or build it here
```

The container serves the built site with nginx on port 8080 as a non-root
user with a read-only filesystem, published on `127.0.0.1:${PHOTOEDITOR_PORT:-8080}`.
Put a reverse proxy in front of it for HTTPS.

## Publishing

`.github/workflows/dockerhub-build-push.yml` calls the shared
`lxrbckl-labs/.github` workflow on every push to `main`, but it only builds
when the commit message starts with `publish`. So ordinary pushes ship
nothing; a release is a commit named `publish` (an empty one is fine):

```bash
git commit --allow-empty -m "publish" && git push
```

The arm64 image lands on Docker Hub as `:main` and `:<sha>`, and Watchtower on
the host rolls the container.

## Limits

- Needs WebGL 2 (every current browser).
- Photos above 16 megapixels, or wider than the graphics card allows, are
  scaled down on open.
- Only the photo being edited is held at full size; the rest are decoded again
  when selected or exported. A zip of many large photos is still built in
  memory, so very large batches can fail on a phone.
- Which file types open depends on the browser (HEIC opens in Safari only).
