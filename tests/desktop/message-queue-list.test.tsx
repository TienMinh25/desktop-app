import { expect, test } from "bun:test"
import { renderToStaticMarkup } from "react-dom/server"
import { MessageQueueList } from "../../src/desktop/renderer/pages/WorkspacePage/components/PromptBar/components/MessageQueueList"
import { canManageQueuedPrompt } from "../../src/desktop/renderer/stores/workspace/chat.store"

test("queued prompts stay visible when their queue controls are unavailable", () => {
  const html = renderToStaticMarkup(<MessageQueueList
    items={[
      { requestId: "renderer", prompt: "Editable prompt", model: "gpt-5.4", approvalMode: "manual" },
      { requestId: "harness", prompt: "Already sent to the harness" },
    ]}
    canManageItem={(item) => canManageQueuedPrompt(item)}
    onSendNow={() => {}}
    onEdit={() => {}}
    onDelete={() => {}}
  />)
  expect(html).toContain("Editable prompt")
  expect(html).toContain("Already sent to the harness")
  for (const label of ["Send now", "Edit", "Delete"]) {
    expect(html.split(`aria-label="${label}"`)).toHaveLength(2)
  }
})
