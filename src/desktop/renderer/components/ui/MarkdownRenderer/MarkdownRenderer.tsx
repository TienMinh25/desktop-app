import { Fragment, memo, useState, type ReactNode } from "react"
import { toast } from "../../../stores/app/toast.store"
import { usePromptSettingsStore } from "../../../stores/workspace/prompt-settings.store"
import {
  isLocalFileLink,
  isSafeMarkdownUrl,
  parseMarkdownBlocks,
  type MarkdownListNode,
} from "../../../utils/markdown"
import styles from "./MarkdownRenderer.module.scss"

interface MarkdownRendererProps {
  content: string
}

const INLINE_TOKEN_REGEX =
  /(`[^`]+`|\*\*[\s\S]+?\*\*|__[\s\S]+?__|~~[\s\S]+?~~|\*[^*\n]+\*|_[^_\n]+_|!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\)|https?:\/\/[^\s<>()]+[^\s<>().,;!?])/

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = []
  let rest = text
  let idx = 0

  while (rest.length > 0) {
    const match = INLINE_TOKEN_REGEX.exec(rest)
    if (!match) {
      nodes.push(rest)
      break
    }

    if (match.index > 0) {
      nodes.push(rest.slice(0, match.index))
    }

    const token = match[0]!
    const key = `${keyPrefix}-${idx++}`

    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code key={key} className={styles.inlineCode}>
          {token.slice(1, -1)}
        </code>,
      )
    } else if (
      (token.startsWith("**") && token.endsWith("**")) ||
      (token.startsWith("__") && token.endsWith("__"))
    ) {
      nodes.push(<strong key={key}>{renderInline(token.slice(2, -2), `${key}-b`)}</strong>)
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      nodes.push(<del key={key}>{renderInline(token.slice(2, -2), `${key}-s`)}</del>)
    } else if (
      (token.startsWith("*") && token.endsWith("*")) ||
      (token.startsWith("_") && token.endsWith("_"))
    ) {
      nodes.push(<em key={key}>{renderInline(token.slice(1, -1), `${key}-i`)}</em>)
    } else if (token.startsWith("![")) {
      const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(token)
      if (imgMatch && isSafeMarkdownUrl(imgMatch[2]!)) {
        nodes.push(
          <img
            key={key}
            className={styles.inlineImage}
            src={imgMatch[2]!}
            alt={imgMatch[1] ?? ""}
          />,
        )
      } else {
        nodes.push(token)
      }
    } else if (token.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token)
      if (linkMatch && isSafeMarkdownUrl(linkMatch[2]!)) {
        nodes.push(
          <a
            key={key}
            className={styles.link}
            href={linkMatch[2]!}
            target="_blank"
            rel="noreferrer"
          >
            {renderInline(linkMatch[1]!, `${key}-a`)}
          </a>,
        )
      } else if (linkMatch && isLocalFileLink(linkMatch[2]!)) {
        const targetPath = linkMatch[2]!.trim()
        nodes.push(
          <button
            key={key}
            type="button"
            className={styles.fileLinkBtn}
            title={targetPath}
            onClick={() => {
              const workspacePath = usePromptSettingsStore.getState().selectedFolder?.path ?? null
              void window.desktop
                ?.openLocalFile?.(targetPath, workspacePath)
                .then((result) => {
                  if (!result?.ok) {
                    toast.error(
                      result?.error === "missing"
                        ? `File not found: ${targetPath}`
                        : `Cannot open file: ${targetPath}`,
                    )
                  }
                })
                .catch(() => {
                  toast.error(`Cannot open file: ${targetPath}`)
                })
            }}
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M4 2.5h5l3 3v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1Z"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinejoin="round"
              />
              <path d="M9 2.5v3h3" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
            </svg>
            <span>{renderInline(linkMatch[1]!, `${key}-f`)}</span>
          </button>,
        )
      } else {
        nodes.push(token)
      }
    } else if (/^https?:\/\//.test(token) && isSafeMarkdownUrl(token)) {
      nodes.push(
        <a key={key} className={styles.link} href={token} target="_blank" rel="noreferrer">
          {token}
        </a>,
      )
    } else {
      nodes.push(token)
    }

    rest = rest.slice(match.index + token.length)
  }

  return nodes
}

function renderList(node: MarkdownListNode, keyPrefix: string): ReactNode {
  const ListTag = node.type === "ol" ? "ol" : "ul"
  const hasTasks = node.items.some((item) => item.checked !== undefined)

  return (
    <ListTag
      key={keyPrefix}
      start={node.type === "ol" ? node.start : undefined}
      className={`${styles.list} ${hasTasks ? styles.taskList : ""}`}
    >
      {node.items.map((item, itemIdx) => {
        const itemKey = `${keyPrefix}-li-${itemIdx}`
        return (
          <li key={itemKey} className={item.checked !== undefined ? styles.taskItem : undefined}>
            {item.checked !== undefined && (
              <input
                type="checkbox"
                checked={item.checked}
                readOnly
                className={styles.taskCheckbox}
                aria-label={item.checked ? "Completed task" : "Pending task"}
              />
            )}
            <span>{renderInline(item.text, itemKey)}</span>
            {item.children && renderList(item.children, `${itemKey}-nested`)}
          </li>
        )
      })}
    </ListTag>
  )
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    })
  }

  return (
    <div className={styles.codeBlock}>
      <div className={styles.codeHeader}>
        <span className={styles.codeLang}>{lang || "text"}</span>
        <button type="button" className={styles.codeCopyBtn} onClick={handleCopy}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className={styles.codePre}>
        <code>{code}</code>
      </pre>
    </div>
  )
}

/** Zero-dependency, XSS-safe Markdown renderer for assistant responses. */
export const MarkdownRenderer = memo(function MarkdownRenderer({ content }: MarkdownRendererProps) {
  const blocks = parseMarkdownBlocks(content)

  return (
    <div className={styles.markdown}>
      {blocks.map((block, index) => {
        const key = `md-${index}`
        switch (block.type) {
          case "heading": {
            const Tag = `h${block.level}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6"
            return (
              <Tag key={key} className={styles.heading}>
                {renderInline(block.text, key)}
              </Tag>
            )
          }
          case "code":
            return <CodeBlock key={key} lang={block.lang} code={block.code} />
          case "hr":
            return <hr key={key} className={styles.hr} />
          case "ul":
          case "ol":
            return renderList(block, key)
          case "blockquote":
            return (
              <blockquote key={key} className={styles.blockquote}>
                {block.lines.map((line, lineIdx) => (
                  <Fragment key={`${key}-q-${lineIdx}`}>
                    {lineIdx > 0 && <br />}
                    {renderInline(line, `${key}-q-${lineIdx}`)}
                  </Fragment>
                ))}
              </blockquote>
            )
          case "table":
            return (
              <div key={key} className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      {block.headers.map((header, hIdx) => (
                        <th
                          key={`${key}-th-${hIdx}`}
                          style={{ textAlign: block.alignments[hIdx] ?? "left" }}
                        >
                          {renderInline(header, `${key}-th-${hIdx}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rIdx) => (
                      <tr key={`${key}-tr-${rIdx}`}>
                        {row.map((cell, cIdx) => (
                          <td
                            key={`${key}-td-${rIdx}-${cIdx}`}
                            style={{ textAlign: block.alignments[cIdx] ?? "left" }}
                          >
                            {renderInline(cell, `${key}-td-${rIdx}-${cIdx}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          case "paragraph":
            return (
              <p key={key} className={styles.paragraph}>
                {block.lines.map((line, lineIdx) => (
                  <Fragment key={`${key}-p-${lineIdx}`}>
                    {lineIdx > 0 && <br />}
                    {renderInline(line, `${key}-p-${lineIdx}`)}
                  </Fragment>
                ))}
              </p>
            )
        }
      })}
    </div>
  )
})
