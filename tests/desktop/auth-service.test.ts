import { describe, expect, it } from "bun:test"
import type { fetch as undiciFetch } from "undici"
import type { AuthTokenPair } from "../../src/contracts/auth"
import { AuthService, AuthServiceError } from "../../src/desktop/main/auth-service"
import type { AuthSessionStore } from "../../src/desktop/main/auth-session-store"

function createMemorySessionStore(initialTokens?: AuthTokenPair) {
  let stored: { version: 1; username: string; tokens: AuthTokenPair } | null = initialTokens
    ? { version: 1, username: "alice", tokens: initialTokens }
    : null
  let clearCalls = 0

  const store = {
    async load() {
      return stored
    },
    async save(username: string, tokens: AuthTokenPair) {
      stored = { version: 1, username, tokens }
    },
    async clear() {
      clearCalls += 1
      stored = null
    },
  } as unknown as AuthSessionStore

  return {
    store,
    hasSession: () => stored !== null,
    getClearCalls: () => clearCalls,
  }
}

const SAMPLE_TOKENS: AuthTokenPair = {
  access_token: "access-123",
  refresh_token: "refresh-456",
}

describe("AuthService logout", () => {
  it("clears the local session and fires onSessionExpired on forced logout when the backend throws", async () => {
    const memory = createMemorySessionStore(SAMPLE_TOKENS)
    let expiredCalls = 0
    const failingFetch = (async () => {
      throw new Error("ECONNREFUSED")
    }) as unknown as typeof undiciFetch

    const service = new AuthService(
      memory.store,
      () => {
        expiredCalls += 1
      },
      "https://backend.test",
      failingFetch,
    )

    const result = await service.logout({ force: true })
    expect(result).toEqual({ remoteLogoutSucceeded: false })
    expect(memory.hasSession()).toBe(false)
    expect(memory.getClearCalls()).toBe(1)
    expect(expiredCalls).toBe(1)
    expect(await service.getAuthState()).toEqual({ authenticated: false, username: null })
  })

  it("throws and keeps the local session on normal logout when the backend is down", async () => {
    const memory = createMemorySessionStore(SAMPLE_TOKENS)
    let expiredCalls = 0
    const failingFetch = (async () => {
      throw new Error("ECONNREFUSED")
    }) as unknown as typeof undiciFetch

    const service = new AuthService(
      memory.store,
      () => {
        expiredCalls += 1
      },
      "https://backend.test",
      failingFetch,
    )

    await expect(service.logout()).rejects.toThrow(AuthServiceError)
    expect(memory.hasSession()).toBe(true)
    expect(memory.getClearCalls()).toBe(0)
    expect(expiredCalls).toBe(0)
    expect(await service.getAuthState()).toEqual({ authenticated: true, username: "alice" })
  })

  it("reports remoteLogoutSucceeded: true on forced logout when the backend responds ok", async () => {
    const memory = createMemorySessionStore(SAMPLE_TOKENS)
    let expiredCalls = 0
    const okFetch = (async () => ({
      ok: true,
      status: 200,
      body: { cancel: async () => {} },
    })) as unknown as typeof undiciFetch

    const service = new AuthService(
      memory.store,
      () => {
        expiredCalls += 1
      },
      "https://backend.test",
      okFetch,
    )

    const result = await service.logout({ force: true })
    expect(result).toEqual({ remoteLogoutSucceeded: true })
    expect(memory.hasSession()).toBe(false)
    expect(expiredCalls).toBe(1)
  })
})
