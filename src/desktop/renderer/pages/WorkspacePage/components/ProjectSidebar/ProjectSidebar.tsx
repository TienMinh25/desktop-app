import { useEffect, useRef, useState, type MouseEvent } from "react"
import type { SidebarSearchResult } from "../../../../../../contracts/projects"
import {
  EditIcon,
  FolderOpenOutlineIcon,
  FolderOutlineIcon,
  MoreHorizontalIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
} from "../../../../assets/icons"
import { DESKTOP_MESSAGES, SIDEBAR_SEARCH_CONFIG, SIDEBAR_TREE_CONFIG } from "../../../../constants"
import { ConfirmModal } from "../../../../components/ui/ConfirmModal/ConfirmModal"
import { useClickOutside } from "../../../../hooks/useClickOutside"
import { splitHighlightParts } from "../../../../utils/text"
import {
  newestFirst,
  useChatStore,
  useCustomizeStore,
  useProjectStore,
  type ChatSession,
} from "../../../../stores"
import styles from "./ProjectSidebar.module.scss"

interface SessionMenuState {
  sessionId: string
  top: number
  left: number
}

export function ProjectSidebar() {
  const projects = useProjectStore((state) => state.assignedProjects)
  const selectedProjectId = useProjectStore((state) => state.selectedProjectId)
  const sessions = useProjectStore((state) => state.sessions)
  const activeSessionId = useProjectStore((state) => state.activeSessionId)
  const expandedProjects = useProjectStore((state) => state.expandedProjects)
  const { toggleExpandProject, selectSession, createNewChat, renameSession, deleteSession } =
    useProjectStore((state) => state.actions)

  const isCustomizeActive = useCustomizeStore((state) => state.isOpen)
  const { closeCustomize } = useCustomizeStore((state) => state.actions)

  const turns = useChatStore((state) => state.turns)
  const clearSessionRuntime = useChatStore((state) => state.actions.clearSessionRuntime)

  const displaySelectedProjectId = isCustomizeActive ? null : selectedProjectId
  const displayActiveSessionId = isCustomizeActive ? null : activeSessionId
  const [searchQuery, setSearchQuery] = useState("")
  const [openMenuSession, setOpenMenuSession] = useState<SessionMenuState | null>(null)
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null)
  const [pendingDeleteSessionId, setPendingDeleteSessionId] = useState<string | null>(null)
  const [expandedSessionLists, setExpandedSessionLists] = useState<Record<string, boolean>>({})
  const sessionMenuRef = useRef<HTMLDivElement>(null)

  useClickOutside(sessionMenuRef, () => setOpenMenuSession(null))

  // Search runs in the DB (project name, chat title), the list may be too long to filter here
  const query = searchQuery.trim()
  const [hits, setHits] = useState<SidebarSearchResult | null>(null)
  useEffect(() => {
    if (!query) return setHits(null)
    let stale = false
    const timer = setTimeout(() => {
      window.desktop.searchSidebar(query).then((result) => !stale && setHits(result)).catch(() => !stale && setHits(null))
    }, SIDEBAR_SEARCH_CONFIG.DEBOUNCE_MS)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [query])
  // Until the first result arrives the full list stays on screen
  const searching = !!query && !!hits
  const sessionHit = (session: ChatSession) => !!hits?.sessionIds.includes(session.id)
  const projectHit = (projectId: number) => !!hits?.projectIds.includes(projectId)
  const hasMatch = !searching || projects.some((p) => projectHit(p.id) || sessions.some((s) => s.projectId === p.id && sessionHit(s)))

  const handleSessionMouseEnter = (event: MouseEvent<HTMLDivElement>) => {
    const copyEl = event.currentTarget.querySelector<HTMLElement>(`.${styles.treeSessionCopy}`)
    const titleEl = event.currentTarget.querySelector<HTMLElement>(`.${styles.treeSessionTitle}`)
    const marqueeClass = styles.marqueeActive
    if (!copyEl || !titleEl || !marqueeClass) return

    const overflowWidth = titleEl.scrollWidth - copyEl.clientWidth
    if (overflowWidth > 2) {
      // Constant ~28px/s reading speed regardless of title length
      const durationSec = Math.max(2.8, overflowWidth / 28)
      titleEl.style.setProperty("--marquee-offset", `-${overflowWidth}px`)
      titleEl.style.setProperty("--marquee-duration", `${durationSec}s`)
      titleEl.classList.add(marqueeClass)
    } else {
      titleEl.classList.remove(marqueeClass)
    }
  }

  const handleSessionMouseLeave = (event: MouseEvent<HTMLDivElement>) => {
    const titleEl = event.currentTarget.querySelector<HTMLElement>(`.${styles.treeSessionTitle}`)
    const marqueeClass = styles.marqueeActive
    if (!titleEl || !marqueeClass) return
    titleEl.classList.remove(marqueeClass)
  }

  return (
    <div className={styles.sidebarTop}>
      <div className={styles.sectionHead}>
        <span>Projects</span>
      </div>

      <div className={styles.searchBox}>
        <SearchIcon className={styles.searchIcon} />
        <input
          className={styles.searchInput}
          placeholder="Search projects and chats..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
      </div>

      <div
        className={styles.projectTree}
        aria-label="Projects"
        onScroll={() => {
          if (openMenuSession) setOpenMenuSession(null)
        }}
      >
        {projects.length === 0 ? (
          <div className={styles.sidebarEmpty}>No assigned projects.</div>
        ) : !hasMatch ? (
          <div className={styles.sidebarEmpty}>Nothing matches "{query}".</div>
        ) : (
          projects.map((project) => {
            // Show hits even in a collapsed project
            const isExpanded = searching || !!expandedProjects[project.id]
            const isSelected = displaySelectedProjectId === project.id
            const projectSessions = sessions
              .filter((s) => s.projectId === project.id)
              .sort(newestFirst)
              // A project whose name matches keeps all its chats
              .filter((s) => !searching || projectHit(project.id) || sessionHit(s))
            if (searching && !projectHit(project.id) && projectSessions.length === 0) return null

            const hasMoreSessions =
              !searching && projectSessions.length > SIDEBAR_TREE_CONFIG.DEFAULT_VISIBLE_SESSIONS
            const showAllSessions = Boolean(expandedSessionLists[project.id])
            const visibleSessions =
              hasMoreSessions && !showAllSessions
                ? projectSessions.slice(0, SIDEBAR_TREE_CONFIG.DEFAULT_VISIBLE_SESSIONS)
                : projectSessions

            const displayProjectName = project.key ? `[${project.key}] ${project.name}` : project.name

            return (
              <section
                key={project.id}
                className={`${styles.projectEntry} ${isExpanded ? styles.expanded : ""}`}
              >
                <div className={`${styles.projectEntryHead} ${isSelected ? styles.projectHeadActive : ""}`}>
                  <button
                    type="button"
                    className={`${styles.projectSelect} ${isSelected ? styles.active : ""}`}
                    aria-expanded={isExpanded}
                    onClick={() => {
                      toggleExpandProject(project.id)
                    }}
                  >
                    {isExpanded ? (
                      <FolderOpenOutlineIcon size={15} className={styles.projectFolderIcon} />
                    ) : (
                      <FolderOutlineIcon size={15} className={styles.projectFolderIcon} />
                    )}
                    <span
                      className={styles.projectName}
                      onMouseEnter={(e) => {
                        const el = e.currentTarget
                        if (el.scrollWidth > el.clientWidth) {
                          el.title = displayProjectName
                        } else {
                          el.removeAttribute("title")
                        }
                      }}
                    >
                      {splitHighlightParts(displayProjectName, query).map((part, idx) =>
                        part.isMatch ? (
                          <mark key={idx} className={styles.searchMark}>
                            {part.text}
                          </mark>
                        ) : (
                          part.text
                        ),
                      )}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={styles.projectNewChatBtn}
                    title={`New chat in ${project.name}`}
                    aria-label={`New chat in ${project.name}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      setSearchQuery("")
                      closeCustomize()
                      createNewChat(project.id, { focusPrompt: true })
                    }}
                  >
                    <PlusIcon size={13} />
                  </button>
                </div>

                {isExpanded && (
                  <div className={styles.projectChildren}>
                    {projectSessions.length === 0 ? (
                      <div className={styles.sidebarEmpty}>No chats in this project.</div>
                    ) : (
                      <>
                        {visibleSessions.map((session) => {
                        const isSessionActive = session.id === displayActiveSessionId
                        const isMenuOpen = openMenuSession?.sessionId === session.id
                        const sessionTurn = turns[session.id]
                        const needsApproval = Boolean(sessionTurn?.permission || sessionTurn?.question)
                        const isSessionLoading = Boolean(sessionTurn?.isStreaming && !needsApproval)
                        return (
                          <div
                            key={session.id}
                            className={`${styles.treeSessionRow} ${
                              isSessionActive || isMenuOpen ? styles.active : ""
                            }`}
                            onClick={() => {
                              closeCustomize()
                              selectSession(session.id)
                            }}
                            onMouseEnter={handleSessionMouseEnter}
                            onMouseLeave={handleSessionMouseLeave}
                          >
                            <span className={styles.treeSessionCopy}>
                              {/* window.prompt is not supported in Electron, rename inline */}
                              {editingSessionId === session.id ? (
                                <input
                                  className={styles.renameInput}
                                  aria-label="Chat title"
                                  autoFocus
                                  defaultValue={session.title}
                                  onClick={(e) => e.stopPropagation()}
                                  onFocus={(e) => e.currentTarget.select()}
                                  onKeyDown={(e) => {
                                    // Enter also confirms an IME candidate (Vietnamese, CJK), not the rename
                                    if (e.nativeEvent.isComposing) return
                                    if (e.key === "Escape") e.currentTarget.value = session.title
                                    if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur()
                                  }}
                                  onBlur={(e) => {
                                    setEditingSessionId(null)
                                    const title = e.currentTarget.value.trim()
                                    if (title && title !== session.title) void renameSession(session.id, title)
                                  }}
                                />
                              ) : (
                                <span className={styles.treeSessionTitle}>
                                  {splitHighlightParts(session.title, query).map((part, idx) =>
                                    part.isMatch ? (
                                      <mark key={idx} className={styles.searchMark}>
                                        {part.text}
                                      </mark>
                                    ) : (
                                      part.text
                                    ),
                                  )}
                                </span>
                              )}
                            </span>
                            {editingSessionId !== session.id && needsApproval && (
                              <span className={styles.sessionApprovalBadge}>Needs approval</span>
                            )}
                            {editingSessionId !== session.id && isSessionLoading && (
                              <span
                                className={styles.sessionLoadingSpinner}
                                role="status"
                                aria-label="Generating response"
                              />
                            )}
                            <span
                              className={`${styles.sessionActions} ${
                                isMenuOpen ? styles.menuOpen : ""
                              }`}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                className={styles.sessionMoreButton}
                                title="More options"
                                aria-label={`More options for ${session.title}`}
                                aria-expanded={isMenuOpen}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  if (isMenuOpen) {
                                    setOpenMenuSession(null)
                                    return
                                  }
                                  const rect = e.currentTarget.getBoundingClientRect()
                                  setOpenMenuSession({
                                    sessionId: session.id,
                                    top: rect.bottom + 4,
                                    left: rect.left,
                                  })
                                }}
                              >
                                <MoreHorizontalIcon />
                              </button>
                            </span>
                          </div>
                        )
                      })}
                        {hasMoreSessions && (
                          <div className={styles.seeMoreSessionsRow}>
                            <button
                              type="button"
                              className={styles.seeMoreSessionsBtn}
                              onClick={() =>
                                setExpandedSessionLists((prev) => ({
                                  ...prev,
                                  [project.id]: !showAllSessions,
                                }))
                              }
                            >
                              {showAllSessions ? "See less" : `See all (${projectSessions.length})`}
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </section>
            )
          })
        )}
      </div>

      {openMenuSession && (
        <div
          ref={sessionMenuRef}
          className={styles.sessionContextMenu}
          style={{
            top: `${openMenuSession.top}px`,
            left: `${openMenuSession.left}px`,
          }}
        >
          <button
            type="button"
            className={styles.sessionMenuItem}
            onClick={() => {
              setEditingSessionId(openMenuSession.sessionId)
              setOpenMenuSession(null)
            }}
          >
            <EditIcon size={14} />
            <span>Rename</span>
          </button>

          <button
            type="button"
            className={`${styles.sessionMenuItem} ${styles.sessionMenuDelete}`}
            onClick={() => {
              const targetId = openMenuSession.sessionId
              setOpenMenuSession(null)
              setPendingDeleteSessionId(targetId)
            }}
          >
            <TrashIcon size={14} />
            <span>Delete</span>
          </button>
        </div>
      )}

      {pendingDeleteSessionId && (
        <ConfirmModal
          title={DESKTOP_MESSAGES.PROJECTS.DELETE_CHAT_TITLE}
          message={DESKTOP_MESSAGES.PROJECTS.DELETE_CHAT_CONFIRM}
          confirmLabel="Delete"
          cancelLabel="Cancel"
          variant="danger"
          onConfirm={() => {
            const targetId = pendingDeleteSessionId
            setPendingDeleteSessionId(null)
            void deleteSession(targetId).then((deleted) => {
              if (deleted) clearSessionRuntime(targetId)
            })
          }}
          onCancel={() => setPendingDeleteSessionId(null)}
        />
      )}
    </div>
  )
}
