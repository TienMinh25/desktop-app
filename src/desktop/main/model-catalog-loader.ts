import type { ModelCatalogEntry, ModelCatalogResult } from "../../contracts/model-catalog"

/** Caches the last successful catalog so transient backend failures do not break the picker. */
export function createModelCatalogLoader(
  load: () => Promise<ModelCatalogEntry[]>,
): () => Promise<ModelCatalogResult> {
  let lastSuccess: ModelCatalogEntry[] | null = null

  return async () => {
    try {
      const models = await load()
      lastSuccess = models
      return { models, error: null }
    } catch (cause) {
      if (lastSuccess !== null) {
        return { models: lastSuccess, error: null }
      }
      return {
        models: [],
        error: (cause instanceof Error ? cause.message : String(cause)) || "Failed to load model catalog",
      }
    }
  }
}
