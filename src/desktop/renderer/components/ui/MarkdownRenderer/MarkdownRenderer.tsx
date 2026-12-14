import { Fragment, memo, useEffect, useState, type ReactNode } from "react"
import {
  isLocalFileLink,
  isSafeMarkdownUrl,
  parseMarkdownBlocks,
  type MarkdownListNode,
} from "../../../utils/markdown"
import { openLocalFileWithToast } from "../../../utils/open-local-file"
import { FileIcon } from "../../../assets/icons"
import type { LightboxImage } from "../ImageLightbox/ImageLightbox"
import { Tooltip } from "../Tooltip/Tooltip"
import styles from "./MarkdownRenderer.module.scss"

interface MarkdownRendererProps {
  content: string
  fallbackDirs?: readonly string[]
  onOpenImage?: (image: LightboxImage) => void
}

const IMAGE_FILE_EXT_REGEX = /\.(?:png|jpe?g|gif|webp|bmp|svg|ico)$/i

function isImagePath(targetPath: string): boolean {
  const clean = targetPath.trim().replace(/[?#].*$/, "")
  return IMAGE_FILE_EXT_REGEX.test(clean)
}

function getShortFileName(targetPath: string): string {
  const clean = targetPath.trim().replace(/[\\/]+$/, "")
  return clean.split(/[\\/]/).filter(Boolean).pop() ?? targetPath.trim()
}

function resolveDisplayFullPath(targetPath: string, fallbackDirs?: readonly string[]): string {
  const trimmed = targetPath.trim()
  if (/^(?:[a-zA-Z]:[\\/]|\/|\\\\)/.test(trimmed)) return trimmed
  const baseDir = fallbackDirs?.find(Boolean)?.trim()
  if (!baseDir) return trimmed
  const sep = baseDir.includes("\\") ? "\\" : "/"
  const cleanBase = baseDir.replace(/[\\/]+$/, "")
  const cleanRel = trimmed.replace(/^\.[\\/]/, "").replace(/[\\/]+/g, sep)
  return `${cleanBase}${sep}${cleanRel}`
}

const INLINE_TOKEN_REGEX =
  /(`[^`]+`|\*\*[\s\S]+?\*\*|__[\s\S]+?__|~~[\s\S]+?~~|\*[^*\n]+\*|_[^_\n]+_|!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\)|https?:\/\/[^\s<>()]+[^\s<>().,;!?])/

const PROBABLE_FILE_PATH_REGEX =
  /^(?:[a-zA-Z]:[\\/]|\/|\.\.?[\\/])?(?:[\w .@~()-]+[\\/])*[\w .@~()-]+\.[a-zA-Z0-9]{1,8}(?:#L\d+(?:-L?\d+)?)?(?::\d+(?:-\d+)?)?$/

function extractProbableFilePath(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.includes("\n") || /[={};|&<>*?]/.test(trimmed)) return null
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed) && !/^[a-zA-Z]:[\\/]/.test(trimmed)) return null
  if (!PROBABLE_FILE_PATH_REGEX.test(trimmed)) return null
  return trimmed.replace(/:\d+(?:-\d+)?$/, "")
}

function FileLinkButton({
  targetPath,
  label,
  fallbackDirs,
}: {
  targetPath: string
  label: ReactNode
  fallbackDirs?: readonly string[]
}) {
  const fullPath = resolveDisplayFullPath(targetPath, fallbackDirs)
  return (
    <Tooltip content={fullPath}>
      <button
        type="button"
        className={styles.fileLinkBtn}
        onClick={() => openLocalFileWithToast(fullPath, undefined, fallbackDirs)}
      >
        <FileIcon size={12} />
        <span>{label}</span>
      </button>
    </Tooltip>
  )
}

function LocalMarkdownImage({
  targetPath,
  alt,
  fallbackDirs,
  onOpenImage,
}: {
  targetPath: string
  alt: string
  fallbackDirs?: readonly string[]
  onOpenImage?: (image: LightboxImage) => void
}) {
  const [dataUrl, setDataUrl] = useState<string | null>(null)
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading")
  const fullPath = resolveDisplayFullPath(targetPath, fallbackDirs)
  const dirsKey = fallbackDirs?.join("|") ?? ""

  useEffect(() => {
    let active = true
    const reader = window.desktop?.readImageFile
    if (!reader) {
      setStatus("error")
      return
    }
    setStatus("loading")
    setDataUrl(null)

    const tryRead = async () => {
      const dirs: Array<string | null> = dirsKey ? dirsKey.split("|") : [null]
      for (const dir of dirs) {
        try {
          const loaded = await reader(targetPath, dir)
          if (loaded?.dataUrl) {
            if (active) {
              setDataUrl(loaded.dataUrl)
              setStatus("loaded")
            }
            return
          }
        } catch {
          // Try next fallback directory
        }
      }
      if (active) setStatus("error")
    }

    void tryRead()
    return () => {
      active = false
    }
  }, [targetPath, dirsKey])

  if (status === "loading") {
    return (
      <div
        className={styles.imageSkeleton}
        role="status"
        aria-label={`Loading ${alt || targetPath}`}
      />
    )
  }

  if (status === "error" || !dataUrl) {
    return null
  }

  return (
    <Tooltip content={fullPath}>
      <button
        type="button"
        className={styles.inlineImageButton}
        aria-label={`Open ${alt || targetPath} image preview`}
        onClick={() => onOpenImage?.({ src: dataUrl, name: alt || targetPath })}
      >
        <img className={styles.inlineImage} src={dataUrl} alt={alt || targetPath} loading="lazy" />
      </button>
    </Tooltip>
  )
}

interface CollectedImage {
  targetPath: string
  alt: string
}

function pushUniqueImage(list: CollectedImage[] | undefined, item: CollectedImage) {
  if (!list) return
  if (!list.some((existing) => existing.targetPath === item.targetPath)) {
    list.push(item)
  }
}

function renderInline(
  text: string,
  keyPrefix: string,
  fallbackDirs?: readonly string[],
  onOpenImage?: (image: LightboxImage) => void,
  collectedImages?: CollectedImage[],
): ReactNode[] {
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
      const codeText = token.slice(1, -1)
      const probablePath = extractProbableFilePath(codeText)
      if (probablePath && isImagePath(probablePath) && !collectedImages) {
        nodes.push(
          <LocalMarkdownImage
            key={key}
            targetPath={probablePath}
            alt={codeText}
            fallbackDirs={fallbackDirs}
            onOpenImage={onOpenImage}
          />,
        )
      } else if (probablePath) {
        if (isImagePath(probablePath)) {
          pushUniqueImage(collectedImages, {
            targetPath: probablePath,
            alt: getShortFileName(codeText),
          })
        }
        nodes.push(
          <FileLinkButton
            key={key}
            targetPath={probablePath}
            label={getShortFileName(codeText)}
            fallbackDirs={fallbackDirs}
          />,
        )
      } else {
        nodes.push(
          <code key={key} className={styles.inlineCode}>
            {codeText}
          </code>,
        )
      }
    } else if (
      (token.startsWith("**") && token.endsWith("**")) ||
      (token.startsWith("__") && token.endsWith("__"))
    ) {
      nodes.push(
        <strong key={key}>
          {renderInline(token.slice(2, -2), `${key}-b`, fallbackDirs, onOpenImage, collectedImages)}
        </strong>,
      )
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      nodes.push(
        <del key={key}>
          {renderInline(token.slice(2, -2), `${key}-s`, fallbackDirs, onOpenImage, collectedImages)}
        </del>,
      )
    } else if (
      (token.startsWith("*") && token.endsWith("*")) ||
      (token.startsWith("_") && token.endsWith("_"))
    ) {
      nodes.push(
        <em key={key}>
          {renderInline(token.slice(1, -1), `${key}-i`, fallbackDirs, onOpenImage, collectedImages)}
        </em>,
      )
    } else if (token.startsWith("![")) {
      const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(token)
      const imgUrl = imgMatch?.[2]?.trim()
      const imgAlt = imgMatch?.[1] ?? ""
      if (imgUrl && isSafeMarkdownUrl(imgUrl)) {
        nodes.push(
          <Tooltip key={key} content={imgUrl}>
            <button
              type="button"
              className={styles.inlineImageButton}
              aria-label={`Open ${imgAlt || "image"} preview`}
              onClick={() => onOpenImage?.({ src: imgUrl, name: imgAlt || "image" })}
            >
              <img className={styles.inlineImage} src={imgUrl} alt={imgAlt} />
            </button>
          </Tooltip>,
        )
      } else if (imgUrl && isLocalFileLink(imgUrl)) {
        if (collectedImages) {
          pushUniqueImage(collectedImages, { targetPath: imgUrl, alt: imgAlt })
        } else {
          nodes.push(
            <LocalMarkdownImage
              key={key}
              targetPath={imgUrl}
              alt={imgAlt}
              fallbackDirs={fallbackDirs}
              onOpenImage={onOpenImage}
            />,
          )
        }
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
            {renderInline(linkMatch[1]!, `${key}-a`, fallbackDirs, onOpenImage, collectedImages)}
          </a>,
        )
      } else if (linkMatch && isLocalFileLink(linkMatch[2]!)) {
        const targetPath = linkMatch[2]!.trim()
        if (isImagePath(targetPath) && !collectedImages) {
          nodes.push(
            <LocalMarkdownImage
              key={key}
              targetPath={targetPath}
              alt={linkMatch[1]!}
              fallbackDirs={fallbackDirs}
              onOpenImage={onOpenImage}
            />,
          )
        } else {
          if (isImagePath(targetPath)) {
            pushUniqueImage(collectedImages, { targetPath, alt: linkMatch[1]! })
          }
          nodes.push(
            <FileLinkButton
              key={key}
              targetPath={targetPath}
              label={renderInline(linkMatch[1]!, `${key}-f`, fallbackDirs, onOpenImage)}
              fallbackDirs={fallbackDirs}
            />,
          )
        }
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

function renderList(
  node: MarkdownListNode,
  keyPrefix: string,
  fallbackDirs?: readonly string[],
  onOpenImage?: (image: LightboxImage) => void,
): ReactNode {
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
            <span>{renderInline(item.text, itemKey, fallbackDirs, onOpenImage)}</span>
            {item.children && renderList(item.children, `${itemKey}-nested`, fallbackDirs, onOpenImage)}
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
export const MarkdownRenderer = memo(function MarkdownRenderer({
  content,
  fallbackDirs,
  onOpenImage,
}: MarkdownRendererProps) {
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
                {renderInline(block.text, key, fallbackDirs, onOpenImage)}
              </Tag>
            )
          }
          case "code":
            return <CodeBlock key={key} lang={block.lang} code={block.code} />
          case "hr":
            return <hr key={key} className={styles.hr} />
          case "ul":
          case "ol":
            return renderList(block, key, fallbackDirs, onOpenImage)
          case "blockquote":
            return (
              <blockquote key={key} className={styles.blockquote}>
                {block.lines.map((line, lineIdx) => (
                  <Fragment key={`${key}-q-${lineIdx}`}>
                    {lineIdx > 0 && <br />}
                    {renderInline(line, `${key}-q-${lineIdx}`, fallbackDirs, onOpenImage)}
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
                          {renderInline(header, `${key}-th-${hIdx}`, fallbackDirs, onOpenImage)}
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
                            {renderInline(cell, `${key}-td-${rIdx}-${cIdx}`, fallbackDirs, onOpenImage)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          case "paragraph": {
            const collectedImages: CollectedImage[] = []
            const renderedLines = block.lines.map((line, lineIdx) => (
              <Fragment key={`${key}-p-${lineIdx}`}>
                {lineIdx > 0 && <br />}
                {renderInline(line, `${key}-p-${lineIdx}`, fallbackDirs, onOpenImage, collectedImages)}
              </Fragment>
            ))
            return (
              <Fragment key={key}>
                <p className={styles.paragraph}>{renderedLines}</p>
                {collectedImages.length > 0 && (
                  <div className={styles.paragraphImageGallery}>
                    {collectedImages.map((img, imgIdx) => (
                      <LocalMarkdownImage
                        key={`${key}-gallery-${imgIdx}`}
                        targetPath={img.targetPath}
                        alt={img.alt}
                        fallbackDirs={fallbackDirs}
                        onOpenImage={onOpenImage}
                      />
                    ))}
                  </div>
                )}
              </Fragment>
            )
          }
        }
      })}
    </div>
  )
})
