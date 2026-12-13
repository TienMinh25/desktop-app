import { expect, test } from "bun:test"
import { renderToStaticMarkup } from "react-dom/server"
import { AddCustomConnectorModal } from "../../src/desktop/renderer/pages/WorkspacePage/components/CustomizePanel/connectors/AddCustomConnectorModal"
import { EMPTY_DRAFT } from "../../src/desktop/renderer/pages/WorkspacePage/components/CustomizePanel/connectors/connector-draft"
import { MyConnectorsView } from "../../src/desktop/renderer/pages/WorkspacePage/components/CustomizePanel/connectors/MyConnectorsView"

test("the edit dialog has an accessible title and a saved-secret removal control", () => {
  const html = renderToStaticMarkup(<AddCustomConnectorModal
    draft={{ ...EMPTY_DRAFT, id: 1, savedSecretNames: ["Authorization"] }}
    onClose={() => {}}
    onSave={async () => {}}
  />)
  const title = /<dialog[^>]*aria-labelledby="([^"]+)"/.exec(html)?.[1]
  expect(title).toBeDefined()
  expect(html).toContain(`id="${title}">Edit connector</h2>`)
  expect(html).toMatch(/<label><input[^>]+type="checkbox"[^>]*\/>Remove saved secrets<\/label>/)
})

test("connector rows name their actions and expose the enabled state as a switch", () => {
  const html = renderToStaticMarkup(<MyConnectorsView
    connections={[{
      id: 1, name: "Local", displayName: "Local tools", transport: "stdio",
      command: "tool", enabled: true, secretNames: [],
    }]}
    error={null}
    searchQuery=""
    isSaving={false}
    onToggle={() => {}}
    onEdit={() => {}}
    onRemove={() => {}}
  />)
  expect(html).toContain('aria-label="Edit Local tools"')
  expect(html).toContain('aria-label="Remove Local tools"')
  expect(html).toMatch(/role="switch"[^>]*aria-label="Enable Local tools"[^>]*checked=""/)
})
