import { useCallback, useEffect, useMemo, useRef, useState, type UIEvent } from "react"
import type { McpConnection, McpConnectionInput } from "../../../../../../contracts/mcp-connections"
import type { McpConnectorItem } from "../../../../../../contracts/mcp-registry"
import { ChevronDownIcon, PlusIcon, SearchIcon } from "../../../../assets/icons"
import { ConfirmModal } from "../../../../components/ui/ConfirmModal/ConfirmModal"
import { DESKTOP_MESSAGES, MCP_SEARCH_CONFIG } from "../../../../constants"
import { useClickOutside } from "../../../../hooks/useClickOutside"
import { toast, useCustomizeStore } from "../../../../stores"
import { AddCustomConnectorModal } from "./connectors/AddCustomConnectorModal"
import { ConnectorDetailView } from "./connectors/ConnectorDetailView"
import { draftFromRegistry, EMPTY_DRAFT, type ConnectorDraft } from "./connectors/connector-draft"
import { MyConnectorsView } from "./connectors/MyConnectorsView"
import { ConnectorsTabView } from "./connectors/ConnectorsTabView"
import styles from "./CustomizePanel.module.scss"
import { SkillsTabView } from "./skills/SkillsTabView"
import { LanguageServersTabView } from "./lsp/LanguageServersTabView"

type ConnectorSubTab = "yours" | "discover"

export function CustomizePanel() {
  const mainTab = useCustomizeStore((state) => state.initialTab)
  const openCustomize = useCustomizeStore((state) => state.actions.openCustomize)
  const [subTab, setSubTab] = useState<ConnectorSubTab>("discover")
  const [searchQuery, setSearchQuery] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")

  const [discoverItems, setDiscoverItems] = useState<McpConnectorItem[]>([])
  const [connections, setConnections] = useState<McpConnection[] | null>(null)
  const [connectionsError, setConnectionsError] = useState<string | null>(null)
  const [isSavingConnection, setIsSavingConnection] = useState(false)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [isLoadingInitial, setIsLoadingInitial] = useState(false)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [selectedConnector, setSelectedConnector] = useState<McpConnectorItem | null>(null)
  const [isLoadingDetail, setIsLoadingDetail] = useState(false)

  const [isAddMenuOpen, setIsAddMenuOpen] = useState(false)
  const [connectorDraft, setConnectorDraft] = useState<ConnectorDraft | null>(null)
  const [pendingRemoval, setPendingRemoval] = useState<McpConnection | null>(null)

  const addMenuRef = useRef<HTMLDivElement>(null)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)
  const loadingCursorRef = useRef<string | null>(null)
  const connectionsLoad = useRef<AbortController | null>(null)
  const connectionMutation = useRef(false)

  useEffect(() => {
    setSelectedConnector(null)
  }, [mainTab])

  useClickOutside(addMenuRef, () => setIsAddMenuOpen(false))

  const trimmedSearch = searchQuery.trim()
  const isDiscoverSearchTooShort =
    trimmedSearch.length > 0 && trimmedSearch.length < MCP_SEARCH_CONFIG.MIN_DISCOVER_QUERY_LENGTH

  useEffect(() => {
    if (trimmedSearch.length > 0 && trimmedSearch.length < MCP_SEARCH_CONFIG.MIN_DISCOVER_QUERY_LENGTH) {
      return
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmedSearch)
    }, MCP_SEARCH_CONFIG.DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [trimmedSearch])

  const fetchInitialServers = useCallback(async (search: string) => {
    setIsLoadingInitial(true)
    setLoadError(null)
    loadingCursorRef.current = null
    try {
      const response = await window.desktop.listMcpServers({
        limit: MCP_SEARCH_CONFIG.PAGE_SIZE,
        version: "latest",
        search: search || undefined,
      })
      setDiscoverItems(response.items)
      setNextCursor(response.nextCursor)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to load MCP connectors")
    } finally {
      setIsLoadingInitial(false)
    }
  }, [])

  useEffect(() => {
    void fetchInitialServers(debouncedSearch)
  }, [debouncedSearch, fetchInitialServers])

  const loadMoreServers = useCallback(async () => {
    if (isDiscoverSearchTooShort || !nextCursor || isLoadingInitial || isLoadingMore) return
    if (loadingCursorRef.current === nextCursor) return

    loadingCursorRef.current = nextCursor
    setIsLoadingMore(true)
    try {
      const response = await window.desktop.listMcpServers({
        cursor: nextCursor,
        limit: MCP_SEARCH_CONFIG.PAGE_SIZE,
        version: "latest",
        search: debouncedSearch || undefined,
      })
      setDiscoverItems((prev) => {
        const existingNames = new Set(prev.map((item) => item.serverName))
        const appended = response.items.filter((item) => !existingNames.has(item.serverName))
        return [...prev, ...appended]
      })
      setNextCursor(response.nextCursor)
    } catch (err) {
      loadingCursorRef.current = null
      toast.error(err instanceof Error ? err.message : DESKTOP_MESSAGES.CUSTOMIZE.LOAD_CONNECTORS_FAILED)
    } finally {
      setIsLoadingMore(false)
    }
  }, [isDiscoverSearchTooShort, nextCursor, isLoadingInitial, isLoadingMore, debouncedSearch])

  useEffect(() => {
    if (mainTab !== "connectors" || subTab !== "discover" || selectedConnector) return
    const sentinel = sentinelRef.current
    const root = scrollContainerRef.current
    if (!sentinel || !root) return

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void loadMoreServers()
        }
      },
      { root, rootMargin: `${MCP_SEARCH_CONFIG.SCROLL_THRESHOLD_PX}px` },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [mainTab, subTab, selectedConnector, loadMoreServers])

  const handleContainerScroll = (event: UIEvent<HTMLDivElement>) => {
    if (mainTab !== "connectors" || subTab !== "discover" || selectedConnector) return
    const target = event.currentTarget
    const distanceToBottom = target.scrollHeight - target.scrollTop - target.clientHeight
    if (distanceToBottom < MCP_SEARCH_CONFIG.SCROLL_THRESHOLD_PX) {
      void loadMoreServers()
    }
  }

  const handleOpenConnectorDetail = async (connector: McpConnectorItem) => {
    setSelectedConnector(connector)
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" })
    setIsLoadingDetail(true)
    try {
      const targetVersion = connector.version || "latest"
      const detail = await window.desktop.getMcpServerVersion(
        connector.serverName,
        targetVersion,
      )
      setSelectedConnector((current) =>
        current && current.serverName === connector.serverName ? detail : current,
      )
    } catch {
      // Keep the list item metadata if specific version endpoint fails
    } finally {
      setIsLoadingDetail(false)
    }
  }

  useEffect(() => {
    const load = new AbortController()
    connectionsLoad.current = load
    void window.desktop.listMcpConnections().then(
      (items) => {
        if (!load.signal.aborted) setConnections(() => items)
      },
      (error: unknown) => {
        if (!load.signal.aborted) {
          setConnectionsError(() => error instanceof Error ? error.message : DESKTOP_MESSAGES.CUSTOMIZE.CONNECTORS_LOAD_FAILED)
        }
      },
    )
    return () => load.abort()
  }, [])

  const isConnectorAdded = useCallback(
    (serverName: string) => connections?.some((item) => item.registryName === serverName) ?? false,
    [connections],
  )

  const showYourConnectors = () => {
    setSelectedConnector(null)
    openCustomize("connectors")
    setSubTab("yours")
  }

  // An added card only navigates, so a stray click never deletes saved settings
  const handleConnect = (connector: McpConnectorItem) => {
    if (isConnectorAdded(connector.serverName)) showYourConnectors()
    else setConnectorDraft(draftFromRegistry(connector))
  }

  const handleSaveConnection = async (input: McpConnectionInput) => {
    if (connectionMutation.current) throw new Error("Another connector change is in progress")
    connectionMutation.current = true
    setIsSavingConnection(true)
    try {
      const next = await window.desktop.saveMcpConnection(input)
      // A cancelled confirmation keeps the form open
      if (!next) return
      connectionsLoad.current?.abort()
      setConnections(() => next)
      setConnectionsError(() => null)
      setConnectorDraft((current) => current === connectorDraft ? null : current)
      showYourConnectors()
      toast.success(DESKTOP_MESSAGES.CUSTOMIZE.CONNECTOR_SAVED(input.displayName))
    } finally {
      connectionMutation.current = false
      setIsSavingConnection(() => false)
    }
  }

  const changeConnection = async (change: () => Promise<McpConnection[]>, successMessage: string) => {
    if (connectionMutation.current) return
    connectionMutation.current = true
    setIsSavingConnection(true)
    try {
      const next = await change()
      connectionsLoad.current?.abort()
      setConnections(() => next)
      setConnectionsError(() => null)
      toast.info(successMessage)
    } catch (error) {
      setConnectionsError(() => error instanceof Error ? error.message : DESKTOP_MESSAGES.CUSTOMIZE.CONNECTOR_SAVE_FAILED)
    } finally {
      connectionMutation.current = false
      setIsSavingConnection(() => false)
    }
  }

  const handleEditConnection = (connection: McpConnection) => {
    setConnectorDraft({
      id: connection.id,
      displayName: connection.displayName,
      transport: connection.transport,
      url: connection.url ?? "",
      command: connection.command ?? "",
      args: (connection.args ?? []).join("\n"),
      savedArgs: connection.args,
      registryName: connection.registryName,
      savedSecretNames: connection.secretNames,
    })
  }

  const handleRemoveConnection = (connection: McpConnection) => {
    setPendingRemoval(connection)
  }

  const relatedConnectors = useMemo(() => {
    if (!selectedConnector) return []
    return discoverItems
      .filter((item) => item.serverName !== selectedConnector.serverName)
      .slice(0, 2)
  }, [discoverItems, selectedConnector])

  return (
    <div
      ref={scrollContainerRef}
      className={styles.customizeContainer}
      onScroll={handleContainerScroll}
    >
      {selectedConnector ? (
        <ConnectorDetailView
          connector={selectedConnector}
          isLoadingDetail={isLoadingDetail}
          relatedConnectors={relatedConnectors}
          isConnectorAdded={isConnectorAdded}
          onBack={() => setSelectedConnector(null)}
          onToggleConnect={handleConnect}
          onOpenDetail={(item) => void handleOpenConnectorDetail(item)}
        />
      ) : (
        <div className={styles.customizeInner}>
          <h1 className={styles.pageTitle}>
            {mainTab === "skills"
              ? "Skills"
              : mainTab === "lsp"
                ? "Language Servers"
                : "Connectors"}
          </h1>

          {mainTab === "connectors" && (
            <div className={styles.toolbar}>
              <div className={styles.connectorToolbar}>
                <div className={styles.tabsGroup} role="group" aria-label="Connector views">
                  <button
                    type="button"
                    className={`${styles.tabButton} ${subTab === "yours" ? styles.activeTab : ""}`}
                    onClick={() => setSubTab("yours")}
                  >
                    Yours
                  </button>
                  <button
                    type="button"
                    className={`${styles.tabButton} ${subTab === "discover" ? styles.activeTab : ""}`}
                    onClick={() => setSubTab("discover")}
                  >
                    Discover
                  </button>
                </div>

                <div className={styles.toolbarActions}>
                  <div className={styles.searchWrapper}>
                    <SearchIcon className={styles.searchIcon} />
                    <input
                      className={styles.searchInput}
                      placeholder="Search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                  </div>

                  <div ref={addMenuRef} className={styles.addDropdownWrap}>
                    <button
                      type="button"
                      className={styles.addButton}
                      onClick={() => setIsAddMenuOpen((prev) => !prev)}
                    >
                      <PlusIcon size={12} />
                      <span>Add</span>
                      <ChevronDownIcon size={11} />
                    </button>

                    {isAddMenuOpen && (
                      <div className={styles.addDropdownMenu}>
                        <button
                          type="button"
                          className={styles.addDropdownItem}
                          onClick={() => {
                            setIsAddMenuOpen(false)
                            setConnectorDraft(EMPTY_DRAFT)
                          }}
                        >
                          <PlusIcon size={14} />
                          <span>Add custom connector</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {mainTab === "skills" ? (
            <SkillsTabView />
          ) : mainTab === "lsp" ? (
            <LanguageServersTabView />
          ) : subTab === "yours" ? (
            <MyConnectorsView
              connections={connections}
              error={connectionsError}
              searchQuery={searchQuery}
              isSaving={isSavingConnection}
              onToggle={(connection, enabled) =>
                void changeConnection(
                  () => window.desktop.setMcpConnectionEnabled(connection.id, enabled),
                  DESKTOP_MESSAGES.CUSTOMIZE.CONNECTOR_TOGGLED(connection.displayName, enabled),
                )
              }
              onEdit={handleEditConnection}
              onRemove={handleRemoveConnection}
            />
          ) : (
            <ConnectorsTabView
              discoverItems={discoverItems}
              isLoadingInitial={isLoadingInitial}
              isLoadingMore={isLoadingMore}
              isSearchTooShort={isDiscoverSearchTooShort}
              loadError={loadError}
              nextCursor={nextCursor}
              sentinelRef={sentinelRef}
              isConnectorAdded={isConnectorAdded}
              onOpenDetail={(item) => void handleOpenConnectorDetail(item)}
              onToggleConnect={handleConnect}
            />
          )}
        </div>
      )}

      {connectorDraft && (
        <AddCustomConnectorModal
          draft={connectorDraft}
          onClose={() => setConnectorDraft(null)}
          onSave={handleSaveConnection}
        />
      )}

      {pendingRemoval && (
        <ConfirmModal
          title="Remove connector"
          message={`Remove ${pendingRemoval.displayName} and its saved secrets?`}
          confirmLabel="Remove"
          variant="danger"
          onCancel={() => setPendingRemoval(null)}
          onConfirm={() => {
            const { id, displayName } = pendingRemoval
            setPendingRemoval(null)
            void changeConnection(() => window.desktop.removeMcpConnection(id), DESKTOP_MESSAGES.CUSTOMIZE.CONNECTOR_REMOVED(displayName))
          }}
        />
      )}
    </div>
  )
}
