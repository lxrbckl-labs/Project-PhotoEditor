# Nightglow

A very small photo editor that runs in the browser. Drop a photo, crop it,
give it a night glow, download a PNG. Photos never leave the device: there is
no server side, only static files.

## What it does

- **Open** a photo by dropping it on the window, pasting it, or choosing a file.
- **Crop** freely, or lock the shape to 1:1, 4:5 or 16:9.
- **Night glow** is on by default. Every photo gets its own random variation,
  and **Shuffle** rolls another one.
- **Download PNG** saves the crop at full resolution.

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
| `src/lib/renderer.ts` | WebGL 2 renderer: shaders, preview and PNG export |
| `src/lib/crop.ts` | Crop maths in image pixels (no DOM) |
| `src/lib/image.ts` | Decoding a photo and downloading the result |
| `src/components/editor.tsx` | The editor screen and its toolbar |
| `src/components/crop-overlay.tsx` | The draggable crop box |
| `src/components/dropzone.tsx` | The empty state |
| `src/components/ui/` | shadcn/ui components |

## Develop

```bash
pnpm install
pnpm dev
```

Checks: `pnpm test`, `pnpm typecheck`, `pnpm lint`.

## Run in Docker

```bash
docker compose up -d --build
```

The container serves the built site with nginx on port 8080 as a non-root
user. Put a reverse proxy in front of it for HTTPS.

## Limits

- Needs WebGL 2 (every current browser).
- Photos above 16 megapixels, or wider than the graphics card allows, are
  scaled down on open.
- Which file types open depends on the browser (HEIC opens in Safari only).
