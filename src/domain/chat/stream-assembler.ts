import type { ResponseOutputItem } from "./types"

export type PendingOutputItem =
  | { kind: "message"; id: string; textByContentIndex: Map<number, string> }
  | { kind: "function_call"; id: string; callId: string; name: string; argumentsText: string }
  | { kind: "reasoning"; id: string; doneItem?: ResponseOutputItem }
  | { kind: "other"; id: string; raw: ResponseOutputItem }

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

// The contract sends item_id on every delta and on output_item.done for message/function_call.
// An unknown id is a protocol error: guessing by output_index could put text in the wrong item.
export function findPendingItem(
  itemsByOutputIndex: Map<number, PendingOutputItem>,
  outputIndexByItemId: Map<string, number>,
  itemId: unknown,
  eventName: string,
): PendingOutputItem {
  const outputIndex = typeof itemId === "string" ? outputIndexByItemId.get(itemId) : undefined
  const entry = outputIndex === undefined ? undefined : itemsByOutputIndex.get(outputIndex)
  if (!entry) {
    throw new Error(`${eventName} refers to an unknown item_id`)
  }
  return entry
}
