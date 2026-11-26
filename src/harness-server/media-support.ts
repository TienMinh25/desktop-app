import type { ModelCatalogEntry } from "../contracts/model-catalog"

function hasAnthropicModel(entries: readonly ModelCatalogEntry[], modelName: string): boolean {
  return entries.some((entry) => entry.modelName === modelName && entry.protocol === "anthropic")
}

/** Caches the model catalog for the harness process and refetches once on an unknown model. */
export function createSupportsMediaInput(
  loadCatalog: () => Promise<ModelCatalogEntry[]>,
): (modelName: string) => Promise<boolean> {
  let cached: ModelCatalogEntry[] | null = null
  let inFlight: Promise<ModelCatalogEntry[] | null> | null = null

  const refresh = (): Promise<ModelCatalogEntry[] | null> => {
    if (inFlight) return inFlight
    inFlight = loadCatalog()
      .then((entries) => {
        cached = entries
        return entries
      })
      .catch(() => null)
      .finally(() => {
        inFlight = null
      })
    return inFlight
  }

  return async (modelName: string): Promise<boolean> => {
    if (!modelName) return false
    let entries = cached
    if (entries === null) {
      entries = await refresh()
      if (entries === null) return false
    }

    if (!entries.some((entry) => entry.modelName === modelName)) {
      const refreshed = await refresh()
      if (refreshed === null) return false
      entries = refreshed
    }

    return hasAnthropicModel(entries, modelName)
  }
}
