import {
  ModelCatalogEnvelopeSchema,
  type ModelCatalogItem,
} from "../../contracts/model-catalog"
import type { BackendHttpClient } from "../../infrastructure/http/backend-http-client"

const MODEL_CATALOG_TIMEOUT_MS = 15_000

/** Fetches enabled models from `/api/v2/model-catalog` sorted by provider and model order. */
export async function fetchModelCatalog(http: BackendHttpClient): Promise<ModelCatalogItem[]> {
  const body = await http.getJson<unknown>(
    "/api/v2/model-catalog",
    {},
    AbortSignal.timeout(MODEL_CATALOG_TIMEOUT_MS),
  )
  const parsed = ModelCatalogEnvelopeSchema.safeParse(body)
  if (!parsed.success) {
    throw new Error("Backend returned an invalid model catalog response")
  }

  const providers = [...parsed.data.data.providers]
    .filter((provider) => provider.is_enable !== false)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))

  const result: ModelCatalogItem[] = []
  for (const provider of providers) {
    const models = [...provider.models]
      .filter((model) => model.is_enable !== false)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))

    for (const model of models) {
      result.push({
        id: String(model.id),
        name: model.model_name,
        description: "",
        providerKey: provider.provider_key,
      })
    }
  }

  return result
}
