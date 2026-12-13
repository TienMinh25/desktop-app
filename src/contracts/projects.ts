import { z } from "zod"
import { API_RESPONSE_CODES, ApiMetadataSchema, ApiPaginationSchema } from "./api-response"

// GET /api/v2/projects?source=desktop-app&page=&page_size=
const DesktopProjectSchema = z.object({ id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), key: z.string(), name: z.string(), is_active: z.boolean(), department_id: z.number().nullable().optional() })

// Pagination is required here, the shared metadata schema has it optional
export const DesktopProjectsPageSchema = z.object({
  data: z.array(DesktopProjectSchema),
  metadata: ApiMetadataSchema.extend({ code: z.literal(API_RESPONSE_CODES.SUCCESS), pagination: ApiPaginationSchema }),
}).loose()

export type DesktopProjectsPage = z.input<typeof DesktopProjectsPageSchema>

// IPC payloads for projects and chat sessions (main <-> renderer)
export interface ProjectRow {
  id: number
  key: string
  name: string
  // false once the backend list no longer has the project, its chats stay in the DB
  isAssigned: boolean
  fetchedAt: number
}

export interface SessionRow {
  id: string
  projectId: number
  title: string
  lastPreview: string | null
  updatedAt: number
}

export type RemovedProject = Pick<ProjectRow, "id" | "name">

// syncedAt is null until the first successful sync of this app run
export interface ProjectsListResult {
  projects: ProjectRow[]
  syncedAt: number | null
  error: string | null
  // Only in the broadcast right after the sync that unassigned them, empty otherwise
  removedProjects: RemovedProject[]
}

// Ids of assigned projects whose name matches and sessions whose title matches
export interface SidebarSearchResult {
  projectIds: number[]
  sessionIds: string[]
}
