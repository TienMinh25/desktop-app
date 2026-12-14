import { CodeSlashIcon, ConnectorPlugIcon, StarIcon } from "../../../../assets/icons"
import { useCustomizeStore, type CustomizeTab } from "../../../../stores"
import styles from "./CustomizeSidebar.module.scss"

const CUSTOMIZE_ITEMS: Array<{ id: CustomizeTab; label: string }> = [
  { id: "skills", label: "Skills" },
  { id: "connectors", label: "Connectors" },
  { id: "lsp", label: "Language Servers" },
]

function CustomizeItemIcon({ id }: { id: CustomizeTab }) {
  if (id === "skills") return <StarIcon />
  if (id === "connectors") return <ConnectorPlugIcon />
  return <CodeSlashIcon />
}

export function CustomizeSidebar() {
  const activeTab = useCustomizeStore((state) => state.initialTab)
  const { openCustomize } = useCustomizeStore((state) => state.actions)

  return (
    <div className={styles.sidebarRoot}>
      <div className={styles.header}>Customize</div>

      <nav className={styles.menuList} aria-label="Customize sections">
        {CUSTOMIZE_ITEMS.map((item) => {
          const isActive = activeTab === item.id
          return (
            <button
              key={item.id}
              type="button"
              className={`${styles.menuItem} ${isActive ? styles.active : ""}`}
              onClick={() => openCustomize(item.id)}
              aria-current={isActive ? "page" : undefined}
            >
              <CustomizeItemIcon id={item.id} />
              <span>{item.label}</span>
            </button>
          )
        })}
      </nav>
    </div>
  )
}
