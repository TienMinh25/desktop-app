import { DesktopProjectsPageSchema, type DesktopProjectsPage, type ProjectRow } from "../../contracts/projects"
import type { BackendHttpClient } from "../../infrastructure/http/backend-http-client"

const PAGE_SIZE = 50

export async function fetchProjects(http: BackendHttpClient): Promise<Array<Pick<ProjectRow, "id" | "key" | "name"> & { departmentId: number | null }>> {
  const projects: Array<Pick<ProjectRow, "id" | "key" | "name"> & { departmentId: number | null }> = []
  for (let page = 1; ; page++) {
    const body = await http.getJson<DesktopProjectsPage>(
      `/api/v2/projects?source=desktop-app&page=${page}&page_size=${PAGE_SIZE}`, {}, AbortSignal.timeout(15_000))
    // getJson only casts, the schema is the real check
    const parsed = DesktopProjectsPageSchema.safeParse(body)
    if (!parsed.success) throw new Error("Backend returned no valid project list")
    // Inactive projects are left out so the sync marks them unassigned and keeps their chats
    const active = parsed.data.data.filter((project) => project.is_active)
    // The backend sends department_id 0 for a project without a department
    projects.push(...active.map((project) => ({ id: project.id, key: project.key, name: project.name, departmentId: project.department_id || null })))
    const { has_next, total_pages } = parsed.data.metadata.pagination
    // total_pages also stops a backend that always answers has_next = true
    if (!has_next || page >= total_pages) return projects
  }
}
