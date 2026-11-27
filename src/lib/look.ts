/**
 * A "look" is one roll of the night glow effect: five layers (adjust, bloom,
 * halation, grain, specks) with every value picked inside a range that keeps the
 * result recognisably night glow.
 */
export type Look = {
  /** Stops. Negative darkens. */
  exposure: number
  contrast: number
  saturation: number
  /** Brightness above which pixels start to bloom (0 to 1). */
  bloomThreshold: number
  bloomIntensity: number
  /** Multiplier on the wide blur. 1 is the reference width. */
  bloomRadius: number
  halationThreshold: number
  halationIntensity: number
  /** Multiplier on the tight blur. 1 is the reference width. */
  halationRadius: number
  /** Linear RGB tint of the halo, each channel 0 to 1. */
  halationColor: [number, number, number]
  grainAmount: number
  /** Grain cell size in pixels of a 2000 pixel wide image. */
  grainSize: number
  /** 0 is black and white grain, 1 is fully coloured grain. */
  grainColor: number
  grainSeed: number
  /** Share of grain cells that turn into a rainbow speck (0 to 1). */
  speckDensity: number
  /** Brightness the faintest specks add, about grain level (0 to 1). */
  speckStrength: number
  /** Brightness the rare strongest specks add (0 to 1). */
  speckPeak: number
}

type Range = readonly [min: number, max: number]

/**
 * The ranges a roll picks from. Started from the reference look, then tuned
 * by eye. CLAUDE.md records what was changed and why.
 */
export const RANGES = {
  exposure: [-0.62, -0.42],
  contrast: [1.03, 1.09],
  saturation: [1.0, 1.075],
  bloomThreshold: [0.4, 0.6],
  bloomIntensity: [0.35, 0.65],
  bloomRadius: [0.7, 1.4],
  halationThreshold: [0.3, 0.5],
  halationIntensity: [0.45, 0.95],
  halationRadius: [0.8, 1.8],
  grainAmount: [0.15, 0.35],
  grainSize: [1.0, 2.0],
  grainColor: [0.05, 0.3],
  speckDensity: [0.00066, 0.00174],
  speckStrength: [0.024, 0.048],
  speckPeak: [0.144, 0.24],
} as const satisfies Record<string, Range>

/** Halo hue in degrees. Runs from pink through red to orange, across 0. */
export const HALO_HUE: Range = [-20, 35]

function pick([min, max]: Range, rand: () => number): number {
  return min + (max - min) * rand()
}

/** HSL to RGB, hue in degrees (any value), saturation and lightness 0 to 1. */
export function hslToRgb(
  hue: number,
  saturation: number,
  lightness: number
): [number, number, number] {
  const h = (((hue % 360) + 360) % 360) / 60
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation
  const x = chroma * (1 - Math.abs((h % 2) - 1))
  const m = lightness - chroma / 2
  const [r, g, b] =
    h < 1
      ? [chroma, x, 0]
      : h < 2
        ? [x, chroma, 0]
        : h < 3
          ? [0, chroma, x]
          : h < 4
            ? [0, x, chroma]
            : h < 5
              ? [x, 0, chroma]
              : [chroma, 0, x]
  return [r + m, g + m, b + m]
}

/** Roll a new look. Pass a seeded `rand` for repeatable results. */
export function randomLook(rand: () => number = Math.random): Look {
  return {
    exposure: pick(RANGES.exposure, rand),
    contrast: pick(RANGES.contrast, rand),
    saturation: pick(RANGES.saturation, rand),
    bloomThreshold: pick(RANGES.bloomThreshold, rand),
    bloomIntensity: pick(RANGES.bloomIntensity, rand),
    bloomRadius: pick(RANGES.bloomRadius, rand),
    halationThreshold: pick(RANGES.halationThreshold, rand),
    halationIntensity: pick(RANGES.halationIntensity, rand),
    halationRadius: pick(RANGES.halationRadius, rand),
    halationColor: hslToRgb(
      pick(HALO_HUE, rand),
      pick([0.85, 1], rand),
      pick([0.5, 0.6], rand)
    ),
    grainAmount: pick(RANGES.grainAmount, rand),
    grainSize: pick(RANGES.grainSize, rand),
    grainColor: pick(RANGES.grainColor, rand),
    grainSeed: Math.floor(rand() * 0xffffffff),
    speckDensity: pick(RANGES.speckDensity, rand),
    speckStrength: pick(RANGES.speckStrength, rand),
    speckPeak: pick(RANGES.speckPeak, rand),
  }
}
