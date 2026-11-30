import { networkInterfaces } from "node:os"
import { Headers as UndiciHeaders, type HeadersInit } from "undici"

/** Returns the first non-internal IPv4 address of this machine, or null if unavailable. */
export function getLocalClientIp(): string | null {
  const interfaces = networkInterfaces()
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue
    for (const entry of entries) {
      if (entry.family === "IPv4" && !entry.internal && entry.address) {
        return entry.address
      }
    }
  }
  return null
}

const CANONICAL_HEADER_NAMES: Record<string, string> = {
  "x-client-ip": "X-Client-IP",
  authorization: "Authorization",
  "content-type": "Content-Type",
  accept: "Accept",
}

function formatHeaderName(key: string): string {
  const lower = key.toLowerCase()
  if (CANONICAL_HEADER_NAMES[lower]) return CANONICAL_HEADER_NAMES[lower]
  return lower.replace(/(^|-)([a-z])/g, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`)
}

/** Collects request headers for debug logging, masking sensitive credentials. */
export function buildLoggedHeaders(
  headersInit: HeadersInit | undefined,
  options?: { hasAuthorization?: boolean },
): Record<string, string> {
  const normalized = new UndiciHeaders(headersInit)
  if (options?.hasAuthorization && !normalized.has("authorization")) {
    normalized.set("authorization", "Bearer ***")
  }
  const result: Record<string, string> = {}
  normalized.forEach((value, key) => {
    const displayKey = formatHeaderName(key)
    if (key.toLowerCase() === "authorization") {
      result[displayKey] = value.toLowerCase().startsWith("bearer ") ? "Bearer ***" : "***"
    } else {
      result[displayKey] = value
    }
  })
  return result
}
