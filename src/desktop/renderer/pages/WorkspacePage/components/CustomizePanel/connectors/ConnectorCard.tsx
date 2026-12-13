import type { McpConnectorItem } from "../../../../../../../contracts/mcp-registry"
import { CheckIcon, PlusIcon } from "../../../../../assets/icons"
import styles from "../CustomizePanel.module.scss"
import { ConnectorIcon, VerifiedBadge } from "./ConnectorIcon"

interface ConnectorCardProps {
  item: McpConnectorItem
  isAdded: boolean
  onOpenDetail: (item: McpConnectorItem) => void
  onToggleConnect: (item: McpConnectorItem) => void
}

export function ConnectorCard({
  item,
  isAdded,
  onOpenDetail,
  onToggleConnect,
}: ConnectorCardProps) {
  return (
    <div className={styles.connectorCard} onClick={() => onOpenDetail(item)}>
      <ConnectorIcon item={item} className={styles.cardIconBox} />
      <div className={styles.cardBody}>
        <div className={styles.cardTitleRow}>
          <span className={styles.cardTitle}>{item.title}</span>
          <VerifiedBadge />
        </div>
        <p className={styles.cardDesc}>{item.description}</p>
        <span className={styles.cardAuthor}>by {item.author}</span>
      </div>
      <button
        type="button"
        className={`${styles.cardPlusBtn} ${isAdded ? styles.addedBtn : ""}`}
        title={isAdded ? "Added, open Your connectors" : `Add ${item.title}`}
        onClick={(e) => {
          e.stopPropagation()
          onToggleConnect(item)
        }}
      >
        {isAdded ? <CheckIcon size={13} /> : <PlusIcon size={13} />}
      </button>
    </div>
  )
}
