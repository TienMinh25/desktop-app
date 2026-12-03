import { describe, expect, test } from "bun:test"
import {
  ImageResizeError,
  encodeImageWithinLimit,
  fitImageDimensions,
  type EncodedImage,
  type ImageEncoder,
} from "../../src/desktop/renderer/utils/image-resize"

describe("fitImageDimensions", () => {
  test("scales a landscape image so its longest edge is 1568px", () => {
    expect(fitImageDimensions(4032, 3024)).toEqual({ width: 1568, height: 1176 })
  })

  test("scales a portrait image while preserving its aspect ratio", () => {
    expect(fitImageDimensions(1200, 2400)).toEqual({ width: 784, height: 1568 })
  })

  test("never upscales an image that already fits", () => {
    expect(fitImageDimensions(800, 600)).toEqual({ width: 800, height: 600 })
  })
})

describe("encodeImageWithinLimit", () => {
  test("keeps a transparent image as PNG when it fits", async () => {
    const calls: Array<{ mime: string; quality?: number }> = []
    const encode: ImageEncoder = async (mime, quality) => {
      calls.push({ mime, ...(quality === undefined ? {} : { quality }) })
      return encoded(mime, 4_500_000)
    }

    const result = await encodeImageWithinLimit({ hasTransparency: true, encode })

    expect(result.mime).toBe("image/png")
    expect(calls).toEqual([{ mime: "image/png" }])
  })

  test("tries JPEG quality steps in order until the output fits", async () => {
    const calls: Array<{ mime: string; quality?: number }> = []
    const sizes = new Map<number, number>([
      [0.85, 6_100_000],
      [0.75, 5_300_000],
      [0.65, 4_900_000],
    ])
    const encode: ImageEncoder = async (mime, quality) => {
      calls.push({ mime, ...(quality === undefined ? {} : { quality }) })
      return encoded(mime, sizes.get(quality ?? 0) ?? 9_000_000)
    }

    const result = await encodeImageWithinLimit({ hasTransparency: false, encode })

    expect(result.byteSize).toBe(4_900_000)
    expect(calls).toEqual([
      { mime: "image/jpeg", quality: 0.85 },
      { mime: "image/jpeg", quality: 0.75 },
      { mime: "image/jpeg", quality: 0.65 },
    ])
  })

  test("falls back from an oversized transparent PNG to JPEG", async () => {
    const calls: Array<{ mime: string; quality?: number }> = []
    const encode: ImageEncoder = async (mime, quality) => {
      calls.push({ mime, ...(quality === undefined ? {} : { quality }) })
      return encoded(mime, mime === "image/png" ? 7_000_000 : 4_000_000)
    }

    const result = await encodeImageWithinLimit({ hasTransparency: true, encode })

    expect(result.mime).toBe("image/jpeg")
    expect(calls).toEqual([
      { mime: "image/png" },
      { mime: "image/jpeg", quality: 0.85 },
    ])
  })

  test("rejects when the lowest JPEG quality is still over the byte limit", async () => {
    const qualities: Array<number | undefined> = []
    const encode: ImageEncoder = async (mime, quality) => {
      qualities.push(quality)
      return encoded(mime, 5_000_001)
    }

    await expect(encodeImageWithinLimit({ hasTransparency: false, encode })).rejects.toBeInstanceOf(ImageResizeError)
    expect(qualities).toEqual([0.85, 0.75, 0.65, 0.55])
  })
})

function encoded(mime: EncodedImage["mime"], byteSize: number): EncodedImage {
  return { mime, byteSize, dataUrl: `data:${mime};base64,example` }
}
