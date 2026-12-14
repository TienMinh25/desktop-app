import { HARNESS_EVENT_TYPES, type HarnessEvent } from "../../contracts/events"

export interface UserQuestion {
  requestId: string
  sessionId: string
  prompt: string
  choices?: string[]
}

interface PendingQuestion {
  sessionId: string
  resolve(answer: string): void
  reject(error: Error): void
}

/** Pauses a tool call until the renderer replies to its matching question. */
export class QuestionManager {
  private readonly pending = new Map<string, PendingQuestion>()
  private closed = false

  constructor(private readonly emit: (event: HarnessEvent) => void) {}

  ask(question: UserQuestion): Promise<string> {
    if (this.closed) return Promise.reject(new Error("Question manager closed"))
    const questionRequestId = crypto.randomUUID()
    return new Promise<string>((resolve, reject) => {
      this.pending.set(questionRequestId, { sessionId: question.sessionId, resolve, reject })
      this.emit({ type: HARNESS_EVENT_TYPES.QUESTION_REQUIRED, ...question, questionRequestId })
    })
  }

  cancelSession(sessionId: string): void {
    for (const [questionRequestId, pending] of this.pending) {
      if (pending.sessionId !== sessionId) continue
      this.pending.delete(questionRequestId)
      pending.reject(new Error("Question canceled because its session was deleted"))
    }
  }

  respond(questionRequestId: string, answer: string): void {
    const pending = this.pending.get(questionRequestId)
    if (!pending) return
    this.pending.delete(questionRequestId)
    pending.resolve(answer)
  }

  close(): void {
    this.closed = true
    for (const pending of this.pending.values()) {
      pending.reject(new Error("Question manager closed"))
    }
    this.pending.clear()
  }
}
