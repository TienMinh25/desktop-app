import { z } from "zod"

// "__" is reserved by the mcp_servers.name CHECK
const name = z.string().regex(/^(?!.*__)[A-Za-z0-9_-]{1,32}$/)

export const McpStdioServerConfigSchema = z.object({
  transport: z.literal("stdio").optional(),
  name,
  command: z.string().min(1),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  cwd: z.string().optional(),
})

export const McpHttpServerConfigSchema = z.object({
  transport: z.literal("http"),
  name,
  url: z.string().url(),
  headers: z.record(z.string(), z.string()).optional(),
})

// Runtime config with secrets resolved, only goes main -> harness
export const McpServerConfigSchema = z.union([McpHttpServerConfigSchema, McpStdioServerConfigSchema])

export const McpServerConfigListSchema = z.array(McpServerConfigSchema)
export type McpStdioServerConfig = z.infer<typeof McpStdioServerConfigSchema>
export type McpHttpServerConfig = z.infer<typeof McpHttpServerConfigSchema>
export type McpServerConfig = z.infer<typeof McpServerConfigSchema>
