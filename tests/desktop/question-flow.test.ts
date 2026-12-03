import { describe, expect, test } from "bun:test"
import {
  advanceQuestionFlow,
  closeQuestionFlow,
  getNumberKeyChoiceIndex,
  QUESTION_SKIPPED_ANSWER,
} from "../../src/desktop/renderer/pages/WorkspacePage/components/PromptBar/components/question-flow"

const questions = [{ id: "first" }, { id: "second" }]

describe("question answer flow", () => {
  test("records an exact choice and advances to the next question", () => {
    expect(advanceQuestionFlow(questions, 0, {}, { kind: "choice", value: "Use TypeScript" })).toEqual({
      answers: { first: "Use TypeScript" },
      nextIndex: 1,
      submissions: [],
    })
  })

  test("trims free text and submits all answers on the last question", () => {
    expect(advanceQuestionFlow(questions, 1, { first: "Use TypeScript" }, { kind: "free-text", value: "  Keep it small  " }))
      .toEqual({
        answers: { first: "Use TypeScript", second: "Keep it small" },
        nextIndex: 1,
        submissions: [
          { questionId: "first", answer: "Use TypeScript" },
          { questionId: "second", answer: "Keep it small" },
        ],
      })
  })

  test("skip uses the exact skip response", () => {
    expect(advanceQuestionFlow([{ id: "only" }], 0, {}, { kind: "skip" }).submissions).toEqual([
      { questionId: "only", answer: QUESTION_SKIPPED_ANSWER },
    ])
  })

  test("close keeps answers and skips every unanswered question", () => {
    expect(closeQuestionFlow(
      [{ id: "first" }, { id: "second" }, { id: "third" }],
      { first: "Chosen" },
    )).toEqual([
      { questionId: "first", answer: "Chosen" },
      { questionId: "second", answer: QUESTION_SKIPPED_ANSWER },
      { questionId: "third", answer: QUESTION_SKIPPED_ANSWER },
    ])
  })

  test("maps only available 1-9 number keys to zero-based choice indexes", () => {
    expect(getNumberKeyChoiceIndex("1", 3)).toBe(0)
    expect(getNumberKeyChoiceIndex("3", 3)).toBe(2)
    expect(getNumberKeyChoiceIndex("4", 3)).toBeNull()
    expect(getNumberKeyChoiceIndex("0", 9)).toBeNull()
    expect(getNumberKeyChoiceIndex("a", 9)).toBeNull()
  })
})
