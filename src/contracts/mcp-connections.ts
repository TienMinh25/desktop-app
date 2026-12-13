import { z } from "zod"

const singleLine = (max: number) => z.string().max(max).regex(/^[^\r\n\0]*$/, "Must be a single line")

const base = {
  id: z.number().int().positive().optional(),
  displayName: singleLine(80).trim().min(1),
  // Registry server name, used to show a Discover card as connected
  registryName: singleLine(200).optional(),
}

const isAllowedUrl = (value: string) => {
  let url: URL
  try { url = new URL(value) } catch { return false }
  if (url.username || url.password) return false
  return url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
}

// secrets omitted keeps the saved ones, secrets present replaces them all
export const McpConnectionInputSchema = z.discriminatedUnion("transport", [
  z.object({
    ...base,
    transport: z.literal("stdio"),
    command: singleLine(1000).trim().min(1),
    args: z.array(singleLine(4000)).max(64),
    secrets: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/, "Invalid environment variable name"), singleLine(8000)).optional(),
  }).strict(),
  z.object({
    ...base,
    transport: z.literal("http"),
    url: singleLine(2000).refine(isAllowedUrl, "Use an https URL (http only for localhost) without user or password"),
    secrets: z.record(z.string().regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,128}$/, "Invalid header name"), singleLine(8000)).optional(),
  }).strict(),
])

export type McpConnectionInput = z.infer<typeof McpConnectionInputSchema>

// What the renderer sees, secret values never come back
export interface McpConnection {
  id: number
  name: string
  displayName: string
  transport: "stdio" | "http"
  command?: string
  args?: string[]
  url?: string
  secretNames: string[]
  enabled: boolean
  registryName?: string
}
