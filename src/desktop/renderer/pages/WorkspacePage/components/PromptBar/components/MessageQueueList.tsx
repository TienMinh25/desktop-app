import { EditIcon, SendArrowIcon, TrashIcon } from "../../../../../assets/icons"
import type { QueuedPromptItem } from "../../../../../stores"
import styles from "../PromptBar.module.scss"

interface MessageQueueListProps {
  items: ReadonlyArray<QueuedPromptItem>
  canManageItem: (item: QueuedPromptItem) => boolean
  onSendNow: (requestId: string) => void
  onEdit: (item: QueuedPromptItem) => void
  onDelete: (requestId: string) => void
}

/** Attached queue strip rendered inside the top of the prompt card. */
export function MessageQueueList({
  items,
  canManageItem,
  onSendNow,
  onEdit,
  onDelete,
}: MessageQueueListProps) {
  if (items.length === 0) return null

  return (
    <section className={styles.messageQueueSection} aria-label="Message queue">
      <div className={styles.messageQueueList}>
        {items.map((item, index) => (
          <div key={item.requestId} className={styles.messageQueueItem}>
            <span className={styles.messageQueueIndex}>{index + 1}</span>
            <span className={styles.messageQueueText} title={item.prompt}>
              {item.prompt}
            </span>
            {canManageItem(item) && (
              <div className={styles.messageQueueActions}>
                <button
                  type="button"
                  className={styles.queueIconBtnPrimary}
                  title="Send now"
                  aria-label="Send now"
                  onClick={() => onSendNow(item.requestId)}
                >
                  <SendArrowIcon size={13} />
                </button>
                <button
                  type="button"
                  className={styles.queueIconBtn}
                  title="Edit"
                  aria-label="Edit"
                  onClick={() => onEdit(item)}
                >
                  <EditIcon size={13} />
                </button>
                <button
                  type="button"
                  className={styles.queueIconBtnDanger}
                  title="Delete"
                  aria-label="Delete"
                  onClick={() => onDelete(item.requestId)}
                >
                  <TrashIcon size={13} />
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
