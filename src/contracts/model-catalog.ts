import { z } from "zod"
import { createApiSuccessEnvelopeSchema } from "./api-response"

export const CatalogModelSchema = z
  .object({
    id: z.union([z.string(), z.number()]),
    model_name: z.string().min(1),
    release_date: z.string().optional(),
    context_window: z.number().optional(),
    max_output: z.number().optional(),
    is_enable: z.boolean().optional(),
    sort_order: z.number().optional(),
    capabilities: z
      .object({
        attachment: z.boolean().optional(),
        reasoning: z.boolean().optional(),
        temperature: z.boolean().optional(),
        tool_call: z.boolean().optional(),
      })
      .loose()
      .optional(),
  })
  .loose()

export const CatalogProviderSchema = z
  .object({
    id: z.union([z.string(), z.number()]),
    provider_key: z.string(),
    is_enable: z.boolean().optional(),
    sort_order: z.number().optional(),
    models: z.array(CatalogModelSchema),
  })
  .loose()

export const ModelCatalogDataSchema = z
  .object({
    providers: z.array(CatalogProviderSchema),
  })
  .loose()

export const ModelCatalogEnvelopeSchema = createApiSuccessEnvelopeSchema(ModelCatalogDataSchema)

export interface ModelCatalogItem {
  id: string
  name: string
  description: string
  providerKey?: string
  isDefault?: boolean
}
