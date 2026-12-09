import type { RefObject } from "react"
import { FolderFilledIcon, PaperclipIcon } from "../../../../../assets/icons"
import styles from "../PromptBar.module.scss"

export interface WorkspaceFileOption {
  path: string
  name: string
  dir: string
  kind?: "file" | "folder"
}

interface MentionPopoverProps {
  menuRef: RefObject<HTMLDivElement | null>
  files: readonly WorkspaceFileOption[]
  activeIndex: number
  onHoverIndex: (index: number) => void
  onSelectFile: (path: string) => void
  onOpenFolder?: (path: string) => void
  onBrowseFiles: () => void
}

export function MentionPopover({
  menuRef,
  files,
  activeIndex,
  onHoverIndex,
  onSelectFile,
  onOpenFolder,
  onBrowseFiles,
}: MentionPopoverProps) {
  return (
    <div ref={menuRef} className={styles.mentionPopover} role="listbox" aria-label="Add files and workspace files">
      <div className={styles.popoverSectionTitle}>Add</div>
      <button
        type="button"
        className={styles.mentionItem}
        onMouseDown={(event) => {
          event.preventDefault()
          onBrowseFiles()
        }}
      >
        <span className={styles.popoverAddLabel}>
          <PaperclipIcon size={14} />
          <span>Files in your computer</span>
        </span>
      </button>

      <div className={styles.popoverSectionDivider} />
      <div className={styles.popoverSectionTitle}>Files and sub-folders in your workspace</div>
      {files.length === 0 ? (
        <div className={styles.mentionEmpty}>No Files</div>
      ) : (
        files.map((file, idx) => {
          const isFolder = file.kind === "folder"
          return (
            <button
              key={file.path}
              type="button"
              role="option"
              aria-selected={idx === activeIndex}
              className={`${styles.mentionItem} ${idx === activeIndex ? styles.mentionItemActive : ""}`}
              onMouseDown={(event) => {
                event.preventDefault()
                if (isFolder && onOpenFolder) {
                  onOpenFolder(file.path)
                } else {
                  onSelectFile(file.path)
                }
              }}
              onMouseEnter={() => onHoverIndex(idx)}
            >
              <span className={styles.mentionEntryLabel}>
                {isFolder && <FolderFilledIcon className={styles.mentionFolderIcon} size={14} />}
                <span className={styles.mentionFileName}>{file.name}</span>
              </span>
              {isFolder ? (
                <span className={styles.mentionFileDir} aria-hidden="true">›</span>
              ) : (
                file.dir && <span className={styles.mentionFileDir}>{file.dir}</span>
              )}
            </button>
          )
        })
      )}
    </div>
  )
}
