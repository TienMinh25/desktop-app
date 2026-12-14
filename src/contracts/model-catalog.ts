import { z } from "zod"
import { createApiSuccessEnvelopeSchema } from "./api-response"

const ModelCatalogCapabilitiesSchema = z.object({
  attachment: z.boolean(),
  reasoning: z.boolean(),
  temperature: z.boolean(),
  tool_call: z.boolean(),
}).loose()

const ModelCatalogModelSchema = z.object({
  id: z.number(),
  model_name: z.string().min(1),
  capabilities: ModelCatalogCapabilitiesSchema,
  context_window: z.number(),
  max_output: z.number(),
  is_enable: z.boolean(),
  sort_order: z.number(),
}).loose()

const ModelCatalogProviderSchema = z.object({
  id: z.number(),
  provider_key: z.string(),
  protocol: z.string(),
  is_enable: z.boolean(),
  sort_order: z.number(),
  models: z.array(ModelCatalogModelSchema),
}).loose()

// GET /api/v2/model-catalog
export const ModelCatalogResponseSchema = createApiSuccessEnvelopeSchema(
  z.object({
    providers: z.array(ModelCatalogProviderSchema),
  }).loose(),
)

export type ModelCatalogResponse = z.input<typeof ModelCatalogResponseSchema>

export interface ModelCatalogEntry {
  id: number
  capabilities: z.infer<typeof ModelCatalogCapabilitiesSchema>
  modelName: string
  providerKey: string
  protocol: string
  contextWindow: number
  maxOutput: number
}

export interface ModelCatalogResult {
  models: ModelCatalogEntry[]
  error: string | null
}
