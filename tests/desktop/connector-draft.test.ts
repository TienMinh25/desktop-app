import { expect, it } from "bun:test"
import { draftFromRegistry } from "../../src/desktop/renderer/pages/WorkspacePage/components/CustomizePanel/connectors/connector-draft"
import type { McpConnectorItem } from "../../src/contracts/mcp-registry"

const item = (connectorUrl: string, extra: Partial<McpConnectorItem> = {}) =>
  ({ serverName: "io.example/x", title: "X", connectorUrl, ...extra }) as McpConnectorItem

it("prefills a command for packages and a URL for remotes only", () => {
  expect(draftFromRegistry(item("npm://@scope/pkg@1.2.0"))).toMatchObject({ transport: "stdio", command: "npx", args: "-y\n@scope/pkg@1.2.0", registryName: "io.example/x" })
  expect(draftFromRegistry(item("pypi://tool@0.3.0"))).toMatchObject({ transport: "stdio", command: "uvx", args: "tool@0.3.0" })
  expect(draftFromRegistry(item("https://mcp.example.com/mcp"))).toMatchObject({ transport: "http", url: "https://mcp.example.com/mcp" })
  expect(draftFromRegistry(item("https://github.com/a/b", { repositoryUrl: "https://github.com/a/b" }))).toMatchObject({ url: "", command: "" })
  expect(draftFromRegistry(item("https://registry.test/v0.1/servers/x/versions/1"))).toMatchObject({ url: "" })
  expect(draftFromRegistry(item("npm://--registry=http://evil"))).toMatchObject({ command: "" })
  expect(draftFromRegistry(item("oci://docker.io/a/b@1"))).toMatchObject({ url: "", command: "" })
})
