import { expect, it } from "bun:test"
import type { HarnessEvent } from "../../../src/contracts/events"
import { QuestionManager } from "../../../src/harness/interaction/question-manager"

it("emits a question and resolves only its matching response", async () => {
  const events: HarnessEvent[] = []
  const questions = new QuestionManager((event) => events.push(event))
  const answer = questions.ask({ requestId: "request-1", sessionId: "session-1", prompt: "Which approach?", choices: ["A", "B"] })
  const event = events.find((candidate) => candidate.type === "question.required")
  expect(event).toMatchObject({ requestId: "request-1", sessionId: "session-1", prompt: "Which approach?", choices: ["A", "B"] })
  if (event?.type !== "question.required") throw new Error("Expected a question.required event")

  questions.respond("stale-id", "wrong answer")
  questions.respond(event.questionRequestId, "A")

  await expect(answer).resolves.toBe("A")
})

it("keeps pending questions open until the matching response arrives", async () => {
  const events: HarnessEvent[] = []
  const questions = new QuestionManager((event) => events.push(event))
  const answer = questions.ask({ requestId: "request-2", sessionId: "session-2", prompt: "Continue?" })
  const required = events.find((event) => event.type === "question.required")
  expect(required?.type).toBe("question.required")
  if (required?.type !== "question.required") throw new Error("Expected a question.required event")

  questions.respond(required.questionRequestId, "yes")
  await expect(answer).resolves.toBe("yes")
})

it("rejects all pending questions when the manager closes", async () => {
  const questions = new QuestionManager(() => {})
  const answer = questions.ask({ requestId: "request-3", sessionId: "session-3", prompt: "Need input" })

  questions.close()

  await expect(answer).rejects.toThrow("Question manager closed")
})
