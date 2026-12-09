import { useEffect, useState } from "react"
import type { McpConnectorItem } from "../../../../../../../contracts/mcp-registry"
import { VerifiedSealIcon } from "../../../../../assets/icons"
import { getAvatarGradient, getInitials } from "../../../../../utils/text"
import styles from "../CustomizePanel.module.scss"

export function ConnectorIcon({
  item,
  className,
}: {
  item: McpConnectorItem
  className?: string
}) {
  const [imgFailed, setImgFailed] = useState(false)

  useEffect(() => {
    setImgFailed(false)
  }, [item.iconUrl])

  return (
    <div className={className}>
      {item.iconUrl && !imgFailed ? (
        <img
          src={item.iconUrl}
          alt={item.title}
          loading="lazy"
          onError={() => setImgFailed(true)}
        />
      ) : (
        <div
          className={styles.fallbackGlyph}
          style={{ background: getAvatarGradient(item.serverName || item.title) }}
        >
          {getInitials(item.title)}
        </div>
      )}
    </div>
  )
}

export function VerifiedBadge() {
  return <VerifiedSealIcon className={styles.verifiedIcon} />
}
