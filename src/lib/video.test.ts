import { describe, expect, it } from "vitest"

import {
  clock,
  cover,
  frameAt,
  nextPhotoSeconds,
  parseYouTube,
  timeline,
} from "./video"

const photo = { kind: "image" as const, length: 0 }
const video = (length: number) => ({ kind: "video" as const, length })

describe("timeline", () => {
  it("adds photos at the photo length and videos at their own", () => {
    expect(timeline([photo, video(4.5), photo], 3)).toEqual({
      starts: [0, 3, 7.5],
      total: 10.5,
    })
    expect(timeline([], 3)).toEqual({ starts: [], total: 0 })
  })
})

describe("frameAt", () => {
  const clips = [photo, video(4), photo]

  it("finds the clip and how far into it", () => {
    expect(frameAt(clips, 3, 1)).toEqual({ index: 0, local: 1, fade: 0 })
    expect(frameAt(clips, 3, 4)).toMatchObject({ index: 1, local: 1, fade: 0 })
  })

  it("fades into the next clip at the end of each one", () => {
    expect(frameAt(clips, 3, 2.75)?.fade).toBeCloseTo(0.5)
    // The last clip has nothing to fade into.
    expect(frameAt(clips, 3, 9.9)?.fade).toBe(0)
  })

  it("stays inside the compilation", () => {
    expect(frameAt(clips, 3, -5)).toMatchObject({ index: 0, local: 0 })
    expect(frameAt(clips, 3, 50)?.index).toBe(2)
    expect(frameAt([], 3, 1)).toBeNull()
  })
})

describe("parseYouTube", () => {
  it("reads every kind of YouTube link", () => {
    for (const link of [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ",
      "https://youtube.com/shorts/dQw4w9WgXcQ",
      "https://m.youtube.com/watch?v=dQw4w9WgXcQ&feature=share",
      "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://www.youtube.com/embed/dQw4w9WgXcQ",
    ])
      expect(parseYouTube(link)?.id).toBe("dQw4w9WgXcQ")
  })

  it("keeps the start time", () => {
    expect(parseYouTube("https://youtu.be/dQw4w9WgXcQ?t=42")?.start).toBe(42)
    expect(
      parseYouTube("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s")?.start
    ).toBe(90)
  })

  it("refuses anything else", () => {
    expect(parseYouTube("not a link")).toBeNull()
    expect(parseYouTube("https://vimeo.com/12345")).toBeNull()
    expect(parseYouTube("https://youtube.com/watch?v=short")).toBeNull()
  })
})

describe("small helpers", () => {
  it("steps the photo length 3, 5, 2 and round", () => {
    expect([3, 5, 2].map(nextPhotoSeconds)).toEqual([5, 2, 3])
  })

  it("writes times as m:ss", () => {
    expect(clock(0)).toBe("0:00")
    expect(clock(75.9)).toBe("1:15")
  })

  it("covers a frame, cropping the overflow evenly", () => {
    expect(cover({ w: 200, h: 100 }, { w: 100, h: 100 })).toEqual({
      x: -50,
      y: 0,
      w: 200,
      h: 100,
    })
  })
})
