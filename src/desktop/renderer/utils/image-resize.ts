import type { PromptImageAttachment } from "../../../contracts/commands"

export const MAX_IMAGE_EDGE = 1568
export const MAX_ENCODED_IMAGE_BYTES = 5_000_000
export const JPEG_QUALITY_STEPS = [0.85, 0.75, 0.65, 0.55] as const

export type EncodedImage = Pick<PromptImageAttachment, "dataUrl"> & {
  mime: "image/png" | "image/jpeg"
  byteSize: number
}

export type ImageEncoder = (
  mime: EncodedImage["mime"],
  quality?: number,
) => Promise<EncodedImage>

interface EncodeImageOptions {
  hasTransparency: boolean
  encode: ImageEncoder
  maxBytes?: number
}

export class ImageResizeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ImageResizeError"
  }
}

export function fitImageDimensions(
  width: number,
  height: number,
  maxEdge = MAX_IMAGE_EDGE,
): { width: number; height: number } {
  if (width <= 0 || height <= 0 || maxEdge <= 0) {
    throw new ImageResizeError("Image dimensions are invalid.")
  }

  const scale = Math.min(1, maxEdge / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

export async function encodeImageWithinLimit({
  hasTransparency,
  encode,
  maxBytes = MAX_ENCODED_IMAGE_BYTES,
}: EncodeImageOptions): Promise<EncodedImage> {
  if (hasTransparency) {
    const png = await encode("image/png")
    if (png.byteSize <= maxBytes) return png
  }

  for (const quality of JPEG_QUALITY_STEPS) {
    const jpeg = await encode("image/jpeg", quality)
    if (jpeg.byteSize <= maxBytes) return jpeg
  }

  throw new ImageResizeError("Image could not be compressed below 5 MB.")
}

export async function resizeImageFile(file: File): Promise<PromptImageAttachment> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new ImageResizeError("Could not decode this image.")
  }

  try {
    const dimensions = fitImageDimensions(bitmap.width, bitmap.height)
    const canvas = document.createElement("canvas")
    canvas.width = dimensions.width
    canvas.height = dimensions.height

    const context = canvas.getContext("2d", { willReadFrequently: true })
    if (!context) throw new ImageResizeError("Could not prepare this image for upload.")
    context.drawImage(bitmap, 0, 0, dimensions.width, dimensions.height)

    const hasTransparency = imageDataHasTransparency(
      context.getImageData(0, 0, dimensions.width, dimensions.height).data,
    )
    const encoded = await encodeImageWithinLimit({
      hasTransparency,
      encode: createCanvasEncoder(canvas, hasTransparency),
    })

    return {
      name: replaceImageExtension(file.name || `pasted-image-${Date.now()}`, encoded.mime),
      mime: encoded.mime,
      dataUrl: encoded.dataUrl,
    }
  } finally {
    bitmap.close()
  }
}

function imageDataHasTransparency(data: Uint8ClampedArray): boolean {
  for (let alphaIndex = 3; alphaIndex < data.length; alphaIndex += 4) {
    if (data[alphaIndex] !== 255) return true
  }
  return false
}

function createCanvasEncoder(canvas: HTMLCanvasElement, hasTransparency: boolean): ImageEncoder {
  return async (mime, quality) => {
    const targetCanvas = mime === "image/jpeg" && hasTransparency ? flattenTransparency(canvas) : canvas
    const blob = await canvasToBlob(targetCanvas, mime, quality)
    return {
      mime,
      byteSize: blob.size,
      dataUrl: await blobToDataUrl(blob),
    }
  }
}

function flattenTransparency(source: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas")
  canvas.width = source.width
  canvas.height = source.height
  const context = canvas.getContext("2d")
  if (!context) throw new ImageResizeError("Could not prepare this image for upload.")
  context.fillStyle = "white"
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(source, 0, 0)
  return canvas
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: EncodedImage["mime"], quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new ImageResizeError("Could not encode this image."))),
      mime,
      quality,
    )
  })
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new ImageResizeError("Could not read the resized image."))
    reader.onerror = () => reject(new ImageResizeError("Could not read the resized image."))
    reader.readAsDataURL(blob)
  })
}

function replaceImageExtension(name: string, mime: EncodedImage["mime"]): string {
  const extension = mime === "image/png" ? "png" : "jpg"
  const stem = name.replace(/\.[^./\\]+$/, "") || "pasted-image"
  return `${stem}.${extension}`
}
