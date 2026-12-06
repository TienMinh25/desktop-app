import type { ResponseOutputItem } from "./types"

export type PendingOutputItem =
  | {
      kind: "message"
      outputIndex: number
      id: string
      textByContentIndex: Map<number, string>
      done: boolean
    }
  | {
      kind: "function_call"
      outputIndex: number
      id: string
      callId: string
      name: string
      argumentsText: string
      done: boolean
    }
  | {
      kind: "reasoning"
      outputIndex: number
      id: string
      textByContentIndex: Map<number, string>
      summaryByIndex: Map<number, string>
      doneItem?: ResponseOutputItem
      done: boolean
    }
  | {
      kind: "other"
      outputIndex: number
      id: string
      raw: ResponseOutputItem
      done: boolean
    }

export function assembleOutputItems(itemsByOutputIndex: Map<number, PendingOutputItem>): ResponseOutputItem[] {
  const ordered = [...itemsByOutputIndex.entries()].sort(([a], [b]) => a - b)
  return ordered.map(([, entry]) => {
    switch (entry.kind) {
      case "message":
        return {
          type: "message",
          id: entry.id,
          role: "assistant",
          content: joinIndexedText(entry.textByContentIndex),
        }
      case "function_call":
        return {
          type: "function_call",
          id: entry.id,
          call_id: entry.callId,
          name: entry.name,
          arguments: entry.argumentsText,
        }
      case "reasoning":
        if (!entry.doneItem) {
          throw new Error("Completed reasoning item is missing its replay payload")
        }
        return entry.doneItem
      case "other":
        return entry.raw
    }
  })
}

function joinIndexedText(parts: Map<number, string>): string {
  return [...parts.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, text]) => text)
    .join("")
}

export function findPendingItem(
  itemsByOutputIndex: Map<number, PendingOutputItem>,
  outputIndexByItemId: Map<string, number>,
  itemId: unknown,
  outputIndex: unknown,
): PendingOutputItem | undefined {
  if (typeof itemId === "string") {
    const mappedIndex = outputIndexByItemId.get(itemId)
    if (mappedIndex !== undefined) {
      const byId = itemsByOutputIndex.get(mappedIndex)
      if (byId) return byId
    }
  }
  if (typeof outputIndex === "number" && Number.isInteger(outputIndex)) {
    return itemsByOutputIndex.get(outputIndex)
  }
  return undefined
}

