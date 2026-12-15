import { expect, test } from "bun:test"
import { Headers, Response } from "undici"
import { BackendHttpClient } from "../../../src/infrastructure/http/backend-http-client"
import { fetchProjects } from "../../../src/domain/projects/projects-client"

const tokenProvider = {
  async getAccessToken() { return "login-token" },
  async refreshAccessToken() { return "refreshed-token" },
  async expireSession() {},
}

// Shape of the real GET /api/v2/projects?source=desktop-app response
function page(projects: Array<{ id: number; key: string; name: string; is_active?: boolean; department_id?: number | null }>, hasNext: boolean, code = "0000", totalPages = 2) {
  return {
    data: projects.map((project) => ({ department_id: 7, is_active: true, ...project })),
    metadata: { code, pagination: { page: 1, limit: 50, total_items: projects.length, total_pages: totalPages, has_next: hasNext, has_previous: false } },
  }
}

function backend(pages: object[]) {
  const seen: Array<{ url: string; authorization: string | null }> = []
  const http = new BackendHttpClient("https://company.test", tokenProvider, undefined, async (input, init) => {
    seen.push({ url: String(input), authorization: new Headers(init?.headers).get("authorization") })
    return new Response(JSON.stringify(pages[seen.length - 1]), { status: 200, headers: { "content-type": "application/json" } })
  })
  return { http, seen }
}

test("fetchProjects sends the login token and walks every page", async () => {
  const { http, seen } = backend([
    page([{ id: 42, key: "P-1460", name: "Innocellent" }], true),
    page([{ id: 7, key: "P-7", name: "CRM" }], false),
  ])
  expect(await fetchProjects(http)).toEqual([
    { id: 42, key: "P-1460", name: "Innocellent", departmentId: 7 },
    { id: 7, key: "P-7", name: "CRM", departmentId: 7 },
  ])
  expect(seen).toEqual([
    { url: "https://company.test/api/v2/projects?source=desktop-app&page=1&page_size=50", authorization: "Bearer login-token" },
    { url: "https://company.test/api/v2/projects?source=desktop-app&page=2&page_size=50", authorization: "Bearer login-token" },
  ])
}, 30_000) // BackendHttpClient reads the Windows cert store via PowerShell on first use

test("fetchProjects rejects a response whose code is not 0000", async () => {
  const { http } = backend([page([{ id: 42, key: "P-1460", name: "Innocellent" }], false, "4001")])
  await expect(fetchProjects(http)).rejects.toThrow("Backend returned no valid project list")
})

test("fetchProjects leaves out inactive projects", async () => {
  const { http } = backend([page([{ id: 42, key: "P-1460", name: "Innocellent" }, { id: 9, key: "P-9", name: "Old", is_active: false }], false)])
  expect(await fetchProjects(http)).toEqual([{ id: 42, key: "P-1460", name: "Innocellent", departmentId: 7 }])
})

test("fetchProjects keeps department_id", async () => {
  const { http } = backend([page([{ id: 42, key: "P-1460", name: "Innocellent", department_id: 7 }], false)])
  expect(await fetchProjects(http)).toEqual([expect.objectContaining({ id: 42, departmentId: 7 })])
})

test("fetchProjects accepts a project without department_id", async () => {
  const { http } = backend([page([
    { id: 42, key: "P-1460", name: "Innocellent", department_id: undefined },
    { id: 43, key: "P-1461", name: "CRM", department_id: null },
  ], false)])
  expect(await fetchProjects(http)).toEqual([
    expect.objectContaining({ id: 42, departmentId: null }),
    expect.objectContaining({ id: 43, departmentId: null }),
  ])
})

test("fetchProjects rejects a page without full pagination", async () => {
  const body = page([{ id: 42, key: "P-1460", name: "Innocellent" }], false)
  const { http } = backend([{ ...body, metadata: { code: "0000", pagination: { has_next: false } } }])
  await expect(fetchProjects(http)).rejects.toThrow("Backend returned no valid project list")
})

test("fetchProjects stops at total_pages when has_next stays true", async () => {
  const { http, seen } = backend([
    page([{ id: 42, key: "P-1460", name: "Innocellent" }], true),
    page([{ id: 7, key: "P-7", name: "CRM" }], true),
  ])
  expect(await fetchProjects(http)).toHaveLength(2)
  expect(seen).toHaveLength(2)
})

test("fetchProjects treats department_id 0 as no department", async () => {
  const { http } = backend([page([{ id: 42, key: "P-1460", name: "Innocellent", department_id: 0 }], false)])
  expect(await fetchProjects(http)).toEqual([expect.objectContaining({ departmentId: null })])
})
