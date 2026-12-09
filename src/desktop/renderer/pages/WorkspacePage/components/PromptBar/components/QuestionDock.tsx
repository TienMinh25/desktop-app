import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import { EditIcon, QuestionCircleIcon } from "../../../../../assets/icons"
import type { TurnState } from "../../../../../stores"
import { splitTitleAndBody } from "../../../../../utils/text"
import {
  advanceQuestionFlow,
  closeQuestionFlow,
  getNumberKeyChoiceIndex,
  type QuestionAnswerInput,
  type QuestionSubmission,
} from "../utils/question-flow"
import styles from "./QuestionDock.module.scss"

type DockQuestion = NonNullable<TurnState["question"]>

interface QuestionDockProps {
  className?: string
  questions: readonly DockQuestion[]
  onAnswer: (questionId: string, answer: string) => void
  onStop?: () => void
}

export function QuestionDock({ className, questions, onAnswer }: QuestionDockProps) {
  const [currentIndex, setCurrentIndex] = useState(0)
  const [answers, setAnswers] = useState<Readonly<Record<string, string>>>({})
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({})
  const inputRef = useRef<HTMLInputElement>(null)
  const submittedRef = useRef(false)
  const question = questions[currentIndex]

  const submitResponses = useCallback((submissions: readonly QuestionSubmission[]) => {
    if (submittedRef.current || submissions.length === 0) return
    submittedRef.current = true
    for (const submission of submissions) {
      onAnswer(submission.questionId, submission.answer)
    }
  }, [onAnswer])

  const advance = useCallback((input: QuestionAnswerInput) => {
    const transition = advanceQuestionFlow(questions, currentIndex, answers, input)
    setAnswers(transition.answers)
    setDrafts((current) => {
      if (!question || !(question.id in current)) return current
      const next = { ...current }
      delete next[question.id]
      return next
    })
    if (transition.submissions.length > 0) {
      submitResponses(transition.submissions)
      return
    }
    setCurrentIndex(transition.nextIndex)
  }, [answers, currentIndex, question, questions, submitResponses])

  useEffect(() => {
    if (!question) return
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.repeat ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        document.activeElement === inputRef.current
      ) return

      const choiceIndex = getNumberKeyChoiceIndex(event.key, question.choices?.length ?? 0)
      if (choiceIndex === null) return
      const choice = question.choices?.[choiceIndex]
      if (!choice) return
      event.preventDefault()
      advance({ kind: "choice", value: choice })
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [advance, question])

  if (!question) return null

  const choices = question.choices ?? []
  const committedAnswer = answers[question.id] ?? ""
  const hasDraft = Object.prototype.hasOwnProperty.call(drafts, question.id)
  const selectedChoice = !hasDraft && choices.includes(committedAnswer) ? committedAnswer : null
  const inputValue = hasDraft ? drafts[question.id]! : selectedChoice ? "" : committedAnswer
  const hasAnswer = Boolean(selectedChoice || inputValue.trim())
  const { title } = splitTitleAndBody(question.prompt)
  const accessibleName = title.trim() || "Question"
  const isLastQuestion = currentIndex === questions.length - 1

  const advanceCurrent = () => {
    if (!hasAnswer) return
    advance(selectedChoice
      ? { kind: "choice", value: selectedChoice }
      : { kind: "free-text", value: inputValue })
  }

  const submitCurrent = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    advanceCurrent()
  }

  const close = () => {
    submitResponses(closeQuestionFlow(questions, answers))
  }

  return (
    <section className={`${className ?? ""} ${styles.dock}`.trim()} aria-label={accessibleName} aria-live="polite">
      <div className={styles.header}>
        <div className={styles.headerLabel}>
          <span className={styles.questionIcon} aria-hidden="true">
            <QuestionCircleIcon size={15} />
          </span>
          <span>Question</span>
        </div>
        <div className={styles.headerActions}>
          {questions.length > 1 && (
            <div className={styles.pager} aria-label="Question navigation">
              <button
                type="button"
                aria-label="Previous question"
                disabled={currentIndex === 0}
                onClick={() => setCurrentIndex((index) => Math.max(0, index - 1))}
              >
                ‹
              </button>
              <span>{currentIndex + 1} of {questions.length}</span>
              <button
                type="button"
                aria-label="Next question"
                disabled={currentIndex === questions.length - 1 || !hasAnswer}
                onClick={advanceCurrent}
              >
                ›
              </button>
            </div>
          )}
          <button
            type="button"
            className={styles.closeButton}
            aria-label="Close and skip unanswered questions"
            onClick={close}
          >
            ×
          </button>
        </div>
      </div>

      <div className={styles.prompt}>{question.prompt}</div>

      {choices.length > 0 && (
        <div className={styles.choices} role="group" aria-label={`Choices for ${accessibleName}`}>
          {choices.map((choice, index) => {
            const choiceParts = splitTitleAndBody(choice)
            const isSelected = selectedChoice === choice
            return (
              <button
                key={`${index}-${choice}`}
                type="button"
                className={`${styles.choiceRow} ${isSelected ? styles.choiceSelected : ""}`}
                aria-pressed={isSelected}
                onClick={() => advance({ kind: "choice", value: choice })}
              >
                <span className={styles.keyChip} aria-hidden="true">{index + 1}</span>
                <span className={styles.choiceText}>
                  <span>{choiceParts.title}</span>
                  {choiceParts.body && <span className={styles.choiceDescription}> — {choiceParts.body}</span>}
                </span>
                <span className={styles.choiceArrow} aria-hidden="true">→</span>
              </button>
            )
          })}
        </div>
      )}

      <form className={styles.footer} onSubmit={submitCurrent}>
        <label className={styles.customAnswer}>
          <span className={styles.pencilIcon} aria-hidden="true">
            <EditIcon size={14} />
          </span>
          <input
            ref={inputRef}
            aria-label="Or write your own response"
            value={inputValue}
            maxLength={10_000}
            placeholder="Or write your own response"
            onChange={(event) => setDrafts((current) => ({ ...current, [question.id]: event.target.value }))}
          />
        </label>
        <div className={styles.footerActions}>
          <button type="button" className={styles.skipButton} onClick={() => advance({ kind: "skip" })}>
            Skip
          </button>
          <button type="submit" className={styles.submitButton} disabled={!hasAnswer}>
            {isLastQuestion ? "Submit" : "Next"}
          </button>
        </div>
      </form>
    </section>
  )
}
