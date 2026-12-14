import type { ReactNode } from "react"
import { useLayoutStore } from "../../../stores"
import { NavRail } from "../NavRail/NavRail"
import { Sidebar } from "../Sidebar/Sidebar"
import styles from "./MainLayout.module.scss"

interface MainLayoutProps {
  sidebarContent: ReactNode
  children: ReactNode
}

export function MainLayout({ sidebarContent, children }: MainLayoutProps) {
  const isSidebarCollapsed = useLayoutStore((state) => state.isSidebarCollapsed)

  return (
    <div className={styles.layout}>
      <NavRail />
      <Sidebar isCollapsed={isSidebarCollapsed}>{sidebarContent}</Sidebar>
      <main className={styles.mainContent}>{children}</main>
    </div>
  )
}
