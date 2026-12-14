import {
  ModelCatalogResponseSchema,
  type ModelCatalogEntry,
  type ModelCatalogResponse,
} from "../../contracts/model-catalog"
import type { BackendHttpClient } from "../../infrastructure/http/backend-http-client"

export async function fetchModelCatalog(http: BackendHttpClient): Promise<ModelCatalogEntry[]> {
  const body = await http.getJson<ModelCatalogResponse>(
    "/api/v2/model-catalog",
    {},
    AbortSignal.timeout(15_000),
  )
  // getJson only casts, the schema is the real check
  const parsed = ModelCatalogResponseSchema.safeParse(body)
  if (!parsed.success) throw new Error("Backend returned no valid model catalog")

  return parsed.data.data.providers
    .filter((provider) => provider.is_enable)
    .sort((a, b) => a.sort_order - b.sort_order)
    .flatMap((provider) =>
      provider.models
        .filter((model) => model.is_enable)
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((model) => ({
          id: model.id,
          capabilities: model.capabilities,
          modelName: model.model_name,
          providerKey: provider.provider_key,
          protocol: provider.protocol,
          contextWindow: model.context_window,
          maxOutput: model.max_output,
        })),
    )
}
