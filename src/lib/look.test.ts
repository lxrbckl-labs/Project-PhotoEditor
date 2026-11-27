import { describe, expect, it } from "vitest"

import { hslToRgb, randomLook, RANGES } from "./look"

/** Small repeatable generator so the test does not depend on luck. */
function seeded(seed: number) {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
}

describe("randomLook", () => {
  it("keeps every value inside its range", () => {
    const rand = seeded(7)
    for (let i = 0; i < 500; i++) {
      const look = randomLook(rand)
      for (const [key, [min, max]] of Object.entries(RANGES)) {
        const value = look[key as keyof typeof RANGES]
        expect(value).toBeGreaterThanOrEqual(min)
        expect(value).toBeLessThanOrEqual(max)
      }
    }
  })

  it("always picks a warm halo: red is the strongest channel", () => {
    const rand = seeded(11)
    for (let i = 0; i < 500; i++) {
      const [r, g, b] = randomLook(rand).halationColor
      expect(r).toBeGreaterThan(g)
      expect(r).toBeGreaterThan(b)
    }
  })

  it("gives a different look on each roll", () => {
    const rand = seeded(3)
    expect(randomLook(rand)).not.toEqual(randomLook(rand))
  })

  it("is repeatable for the same seed", () => {
    expect(randomLook(seeded(5))).toEqual(randomLook(seeded(5)))
  })
})

describe("hslToRgb", () => {
  it("converts the primaries", () => {
    expect(hslToRgb(0, 1, 0.5)).toEqual([1, 0, 0])
    expect(hslToRgb(120, 1, 0.5)).toEqual([0, 1, 0])
    expect(hslToRgb(-120, 1, 0.5)).toEqual([0, 0, 1])
  })
})
