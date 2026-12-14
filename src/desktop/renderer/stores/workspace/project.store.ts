import type { ProjectsListResult, RemovedProject, SessionRow } from "../../../../contracts/projects"
import { DESKTOP_MESSAGES } from "../../constants"
import { formatGeneralErrorMessage } from "../../utils/error-message"
import { toast } from "../app/toast.store"
import { createAppStore } from "../create-store"
import { useChatStore } from "./chat.store"
import { usePromptSettingsStore } from "./prompt-settings.store"

const PROJECT_ACTIONS = {
  LOADED: "projects/loaded",
  LOAD_FAILED: "projects/loadFailed",
  CREATE_CHAT: "projects/createChat",
  CLEAR_PROMPT_FOCUS: "projects/clearPromptFocus",
  SELECT_SESSION: "projects/selectSession",
  TOGGLE_EXPAND: "projects/toggleExpand",
  RENAME_SESSION: "projects/renameSession",
  DELETE_SESSION: "projects/deleteSession",
  REMOVED: "projects/removed",
  DISMISS_REMOVED: "projects/dismissRemoved",
  RESET: "projects/reset",
} as const

export interface ProjectItem {
  id: string
  key: string
  name: string
}

export interface ChatSession {
  id: string
  projectId: string
  title: string
  hasHistory: boolean
  updatedAt: number
}

function toChatSession(row: SessionRow): ChatSession {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    hasHistory: false,
    updatedAt: row.updatedAt,
  }
}

export const newestFirst = (a: ChatSession, b: ChatSession) => b.updatedAt - a.updatedAt

interface ProjectStoreState {
  assignedProjects: ProjectItem[]
  loadError: string | null
  isLoaded: boolean
  selectedProjectId: string | null
  sessions: ChatSession[]
  activeSessionId: string | null
  expandedProjects: Record<string, boolean>
  shouldFocusPrompt: boolean
  // Projects the user was just removed from, waiting for the notice to be dismissed
  removedProjects: RemovedProject[]

  actions: {
    initProjects: () => () => void
    selectProject: (projectId: string) => void
    toggleExpandProject: (projectId: string) => void
    selectSession: (sessionId: string) => void
    createNewChat: (projectId?: string | null, options?: { focusPrompt?: boolean }) => void
    clearPromptFocus: () => void
    createSessionForPrompt: (projectId: string, prompt: string) => Promise<string | null>
    renameSession: (sessionId: string, title: string) => Promise<void>
    deleteSession: (sessionId: string) => Promise<boolean>
    dismissRemovedProjects: () => void
    reset: () => void
  }
}

const INITIAL_PROJECT_STATE = {
  assignedProjects: [] as ProjectItem[],
  loadError: null as string | null,
  isLoaded: false,
  selectedProjectId: null as string | null,
  sessions: [] as ChatSession[],
  activeSessionId: null as string | null,
  expandedProjects: {} as Record<string, boolean>,
  shouldFocusPrompt: false,
  removedProjects: [] as RemovedProject[],
}

export const useProjectStore = createAppStore<ProjectStoreState>("ProjectStore", (set, get) => {
  const isAssigned = (projectId: string) =>
    get().assignedProjects.some((project) => project.id === projectId)

  const syncSessionHistory = (sessionId: string | null) => {
    void useChatStore.getState().actions.loadHistory(sessionId)
  }

  return {
    ...INITIAL_PROJECT_STATE,

    actions: {
      initProjects: () => {
      let cancelled = false

      const apply = async ({ projects, syncedAt, error }: ProjectsListResult) => {
        if (projects.length === 0 && syncedAt === null && error === null) return
        const active = projects.filter((project) => project.isAssigned)
        const sessionLists = await Promise.all(
          active.map((project) => window.desktop.listSessions(project.id)),
        )
        if (cancelled) return

        const loaded = sessionLists.flat().map(toChatSession)
        const firstProjectId = active[0]?.id ?? null

        const previousSessionId = get().activeSessionId

        set(
          (state) => {
            const nextSelectedProjectId =
              state.selectedProjectId && active.some((p) => p.id === state.selectedProjectId)
                ? state.selectedProjectId
                : firstProjectId

            const nextActiveSessionId =
              state.activeSessionId && loaded.some((s) => s.id === state.activeSessionId && s.projectId === nextSelectedProjectId)
                ? state.activeSessionId
                : (loaded.find((s) => s.projectId === nextSelectedProjectId)?.id ?? null)

            return {
              loadError: error,
              assignedProjects: active.map(({ id, key, name }) => ({ id, key, name })),
              expandedProjects: Object.fromEntries(
                active.map((project) => [project.id, state.expandedProjects[project.id] ?? false]),
              ),
              sessions: loaded,
              selectedProjectId: nextSelectedProjectId,
              activeSessionId: nextActiveSessionId,
              isLoaded: true,
            }
          },
          false,
          PROJECT_ACTIONS.LOADED,
        )
        const selected = get().activeSessionId
        const selectedProj = get().selectedProjectId
        if (selected !== previousSessionId ||
          (selected && useChatStore.getState().history[selected] === undefined)) {
          syncSessionHistory(selected)
          if (selected) {
            usePromptSettingsStore.getState().actions.loadSessionSettings(selected)
          } else if (selectedProj) {
            usePromptSettingsStore.getState().actions.openProjectDraft(selectedProj)
          }
        }
      }

      const fail = (cause: unknown) => {
        if (cancelled) return
        set(
          {
            loadError: formatGeneralErrorMessage(cause, DESKTOP_MESSAGES.PROJECTS.LOAD_FAILED),
            isLoaded: true,
          },
          false,
          PROJECT_ACTIONS.LOAD_FAILED,
        )
      }

      const unsubscribe = window.desktop.subscribeProjectsChanged((result) => {
        if (result.removedProjects.length > 0) {
          for (const removed of result.removedProjects) {
            usePromptSettingsStore.getState().actions.clearProjectDraft(removed.id)
          }
          set(
            (state) => ({ removedProjects: [...state.removedProjects, ...result.removedProjects] }),
            false,
            PROJECT_ACTIONS.REMOVED,
          )
        }
        void apply(result).catch(fail)
      })
      void window.desktop.listProjects().then(apply).catch(fail)

      return () => {
        cancelled = true
        unsubscribe()
      }
    },

    createNewChat: (projectId = get().selectedProjectId, options?: { focusPrompt?: boolean }) => {
      if (!projectId || !isAssigned(projectId)) return
      usePromptSettingsStore.getState().actions.openProjectDraft(projectId)
      set(
        {
          selectedProjectId: projectId,
          activeSessionId: null,
          shouldFocusPrompt: Boolean(options?.focusPrompt),
        },
        false,
        PROJECT_ACTIONS.CREATE_CHAT,
      )
      syncSessionHistory(null)
    },

    clearPromptFocus: () => {
      if (get().shouldFocusPrompt) {
        set({ shouldFocusPrompt: false }, false, PROJECT_ACTIONS.CLEAR_PROMPT_FOCUS)
      }
    },

    createSessionForPrompt: async (projectId, prompt) => {
      if (!projectId || !isAssigned(projectId)) return null
      const previousSessionId = get().activeSessionId
      const count = get().sessions.filter((s) => s.projectId === projectId).length
      const title = prompt.trim().replace(/\s+/g, " ").slice(0, 120) || `New chat #${count + 1}`
      try {
        const row = await window.desktop.createSession(projectId, title)
        if (!isAssigned(projectId)) return null
        set(
          (state) => ({
            sessions: [toChatSession(row), ...state.sessions],
            activeSessionId: state.selectedProjectId === projectId && state.activeSessionId === previousSessionId
              ? row.id : state.activeSessionId,
            expandedProjects: { ...state.expandedProjects, [projectId]: true },
          }),
          false,
          PROJECT_ACTIONS.CREATE_CHAT,
        )
        if (get().activeSessionId === row.id) syncSessionHistory(row.id)
        return row.id
      } catch (cause) {
        toast.error(DESKTOP_MESSAGES.PROJECTS.CREATE_CHAT_FAILED(formatGeneralErrorMessage(cause)))
        return null
      }
    },

    selectProject: (projectId) => {
      if (!isAssigned(projectId)) return
      const scoped = get()
        .sessions.filter((s) => s.projectId === projectId)
        .sort(newestFirst)

      if (scoped.length > 0 && scoped[0]) {
        get().actions.selectSession(scoped[0].id)
      } else {
        get().actions.createNewChat(projectId)
      }
    },

    toggleExpandProject: (projectId) => {
      set(
        (state) => ({
          expandedProjects: {
            ...state.expandedProjects,
            [projectId]: !state.expandedProjects[projectId],
          },
        }),
        false,
        PROJECT_ACTIONS.TOGGLE_EXPAND,
      )
    },

    selectSession: (sessionId) => {
      const target = get().sessions.find((s) => s.id === sessionId)
      if (!target || !isAssigned(target.projectId)) return
      usePromptSettingsStore.getState().actions.loadSessionSettings(target.id)
      set(
        { selectedProjectId: target.projectId, activeSessionId: target.id },
        false,
        PROJECT_ACTIONS.SELECT_SESSION,
      )
      syncSessionHistory(target.id)
    },

    renameSession: async (sessionId, title) => {
      const newTitle = title.trim()
      if (!newTitle) return
      try {
        await window.desktop.renameSession(sessionId, newTitle)
        set(
          (state) => ({
            sessions: state.sessions.map((s) => (s.id === sessionId ? { ...s, title: newTitle } : s)),
          }),
          false,
          PROJECT_ACTIONS.RENAME_SESSION,
        )
      } catch (cause) {
        toast.error(DESKTOP_MESSAGES.PROJECTS.RENAME_CHAT_FAILED(formatGeneralErrorMessage(cause)))
      }
    },

    deleteSession: async (sessionId) => {
      try {
        await window.desktop.deleteSession(sessionId)
      } catch (cause) {
        toast.error(DESKTOP_MESSAGES.PROJECTS.DELETE_CHAT_FAILED(formatGeneralErrorMessage(cause)))
        return false
      }

      const previousSessionId = get().activeSessionId
      const targetProjectId = get().sessions.find((s) => s.id === sessionId)?.projectId ?? get().selectedProjectId
      const wasActive = previousSessionId === sessionId
      usePromptSettingsStore.getState().actions.clearSessionSettings(sessionId)
      set((state) => {
        const sessions = state.sessions.filter((s) => s.id !== sessionId)
        return {
          sessions,
          activeSessionId: state.activeSessionId === sessionId ? null : state.activeSessionId,
        }
      }, false, PROJECT_ACTIONS.DELETE_SESSION)
      if (wasActive) {
        if (targetProjectId) {
          usePromptSettingsStore.getState().actions.openProjectDraft(targetProjectId)
        }
        syncSessionHistory(null)
      }
      return true
    },

    dismissRemovedProjects: () => set({ removedProjects: [] }, false, PROJECT_ACTIONS.DISMISS_REMOVED),

    reset: () => {
      set(INITIAL_PROJECT_STATE, false, PROJECT_ACTIONS.RESET)
      syncSessionHistory(null)
    },
    },
  }
})
