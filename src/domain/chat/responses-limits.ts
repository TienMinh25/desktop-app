/** Application-side limits for requests sent through the Responses API. */
export const RESPONSES_LIMITS = {
  inputFileBytes: 40_000_000,
  inputFilesPerRequestBytes: 40_000_000,
  inputImagesPerRequestBytes: 400_000_000,
  serializedRequestBytes: 400_000_000,
} as const

/** Gateway-independent image MIME types accepted by POST /api/v2/chat/responses. */
export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
] as const
