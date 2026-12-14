export const QUESTION_SKIPPED_ANSWER = "User skipped this question."

export interface QuestionFlowItem {
  id: string
}

export interface QuestionSubmission {
  questionId: string
  answer: string
}

export type QuestionAnswerInput =
  | { kind: "choice"; value: string }
  | { kind: "free-text"; value: string }
  | { kind: "skip" }

export interface QuestionFlowTransition {
  answers: Readonly<Record<string, string>>
  nextIndex: number
  submissions: readonly QuestionSubmission[]
}

export function resolveQuestionAnswer(input: QuestionAnswerInput): string | null {
  if (input.kind === "skip") return QUESTION_SKIPPED_ANSWER
  if (input.kind === "choice") return input.value || null
  return input.value.trim() || null
}

export function advanceQuestionFlow(
  questions: readonly QuestionFlowItem[],
  currentIndex: number,
  answers: Readonly<Record<string, string>>,
  input: QuestionAnswerInput,
): QuestionFlowTransition {
  const question = questions[currentIndex]
  const answer = resolveQuestionAnswer(input)
  if (!question || !answer) {
    return { answers, nextIndex: currentIndex, submissions: [] }
  }

  const nextAnswers = { ...answers, [question.id]: answer }
  if (currentIndex < questions.length - 1) {
    return { answers: nextAnswers, nextIndex: currentIndex + 1, submissions: [] }
  }

  const firstUnansweredIndex = questions.findIndex((item) => !nextAnswers[item.id])
  if (firstUnansweredIndex >= 0) {
    return { answers: nextAnswers, nextIndex: firstUnansweredIndex, submissions: [] }
  }

  return {
    answers: nextAnswers,
    nextIndex: currentIndex,
    submissions: questions.map((item) => ({ questionId: item.id, answer: nextAnswers[item.id]! })),
  }
}

export function closeQuestionFlow(
  questions: readonly QuestionFlowItem[],
  answers: Readonly<Record<string, string>>,
): readonly QuestionSubmission[] {
  return questions.map((question) => ({
    questionId: question.id,
    answer: answers[question.id] || QUESTION_SKIPPED_ANSWER,
  }))
}

export function getNumberKeyChoiceIndex(key: string, choiceCount: number): number | null {
  if (!/^[1-9]$/.test(key)) return null
  const index = Number(key) - 1
  return index < choiceCount ? index : null
}
