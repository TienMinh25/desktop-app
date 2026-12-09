import { useEffect, useRef, useState } from "react"
import { CheckIcon, FolderOutlineIcon } from "../../../../../assets/icons"
import { useClickOutside } from "../../../../../hooks/useClickOutside"
import type { FolderItem } from "../../../../../stores"
import styles from "../PromptBar.module.scss"

interface FolderSelectorMenuProps {
  selectedFolder: FolderItem | null
  recentFolders: ReadonlyArray<FolderItem>
  onSelectFolder: (folder: FolderItem) => void
  onClearFolder: () => void
}

export function FolderSelectorMenu({
  selectedFolder,
  recentFolders,
  onSelectFolder,
  onClearFolder,
}: FolderSelectorMenuProps) {
  const [homeFolder, setHomeFolder] = useState<FolderItem | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let active = true
    void window.desktop?.getHomeFolder?.().then((info) => {
      if (active && info?.name) {
        setHomeFolder(info)
      }
    }).catch(() => {})
    return () => {
      active = false
    }
  }, [])

  useClickOutside(containerRef, () => setIsOpen(false))

  const handleOpenFolderDialog = async () => {
    setIsOpen(false)
    let pickedFolder: FolderItem | null = null

    if (window.desktop?.selectFolder) {
      try {
        const result = await window.desktop.selectFolder()
        if (result && typeof result === "object" && result.name) {
          pickedFolder = { name: result.name, path: result.path }
        } else if (typeof result === "string" && result) {
          pickedFolder = { name: result, path: result }
        }
      } catch {
        pickedFolder = null
      }
    } else if (window.showDirectoryPicker) {
      try {
        const directoryHandle = await window.showDirectoryPicker()
        if (directoryHandle?.name) {
          pickedFolder = { name: directoryHandle.name, path: directoryHandle.name }
        }
      } catch {
        return
      }
    }

    if (pickedFolder) {
      onSelectFolder(pickedFolder)
    }
  }

  return (
    <div className={styles.promptBottomBar}>
      <div className={styles.folderSelectorContainer} ref={containerRef}>
        {isOpen && (
          <div className={styles.folderPopoverMenu}>
            <button
              type="button"
              className={styles.folderMenuItem}
              onClick={() => {
                onClearFolder()
                setIsOpen(false)
              }}
            >
              <span>{homeFolder?.name ? `${homeFolder.name} (default)` : "Home directory (default)"}</span>
              {selectedFolder === null && (
                <CheckIcon size={14} className={styles.folderCheckIcon} />
              )}
            </button>

            <div className={styles.folderMenuDivider} />

            <div className={styles.folderSectionLabel}>Recent</div>
            {recentFolders.length === 0 ? (
              <div className={styles.folderEmptyRecent}>No recent folders</div>
            ) : (
              recentFolders.map((folderItem) => {
                const isCurrentFolder = selectedFolder?.path === folderItem.path
                return (
                  <button
                    key={folderItem.path}
                    type="button"
                    className={styles.folderMenuItem}
                    title={folderItem.path}
                    onClick={() => {
                      onSelectFolder(folderItem)
                      setIsOpen(false)
                    }}
                  >
                    <span className={styles.folderItemName}>{folderItem.name}</span>
                    {isCurrentFolder && (
                      <CheckIcon size={14} className={styles.folderCheckIcon} />
                    )}
                  </button>
                )
              })
            )}

            <div className={styles.folderMenuDivider} />

            <button type="button" className={styles.folderMenuItem} onClick={handleOpenFolderDialog}>
              <span>Open folder...</span>
            </button>
          </div>
        )}

        <button
          type="button"
          className={`${styles.folderTriggerButton} ${isOpen ? styles.folderTriggerActive : ""}`}
          title={selectedFolder?.path ?? homeFolder?.path ?? "Using your home directory; choose a folder to change it"}
          onClick={() => setIsOpen((prev) => !prev)}
        >
          <FolderOutlineIcon size={14} className={styles.folderTriggerIcon} />
          <span>{selectedFolder ? selectedFolder.name : (homeFolder?.name || "Home directory")}</span>
        </button>
      </div>
    </div>
  )
}
