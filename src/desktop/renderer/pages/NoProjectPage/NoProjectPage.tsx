import { FolderAlertIcon } from "../../assets/icons"
import { MainLayout } from "../../components/layout/MainLayout/MainLayout"
import { APP_CONFIG } from "../../constants"
import { useAuthStore } from "../../stores"
import styles from "./NoProjectPage.module.scss"

export function NoProjectPage() {
  const { openSignOutConfirm } = useAuthStore((state) => state.actions)

  const sidebarContent = (
    <div className={styles.sidebarSection}>
      <div className={styles.brand}>C-CodeX</div>
      <div className={styles.accessState}>
        <span className={styles.accessDot} />
        Account active
      </div>
    </div>
  )

  return (
    <MainLayout sidebarContent={sidebarContent}>
      <div className={styles.main} aria-labelledby="noProjectTitle">
        <div className={styles.emptyAccessCard}>
          <div className={styles.emptyAccessIcon}>
            <FolderAlertIcon />
          </div>

          <div className={styles.eyebrow}>PROJECT ACCESS</div>
          <h1 id="noProjectTitle" className={styles.title}>
            No projects assigned
          </h1>
          <p className={styles.lead}>
            Your CMC Global account is active, but no active projects are currently allocated to
            you.
          </p>

          <div className={styles.divider} />

          <div className={styles.nextTitle}>To start using C-CodeX</div>

          <div className={styles.accessStep}>
            <span>1</span>
            <div>
              <strong>Contact AMS support</strong>
              <p>Ask them to verify your C-CodeX access and project membership.</p>
            </div>
          </div>

          <div className={styles.accessStep}>
            <span>2</span>
            <div>
              <strong>Contact your Project Manager (PM)</strong>
              <p>Ask your PM to allocate you to an active project in the project system.</p>
            </div>
          </div>

          <p className={styles.accessNote}>
            Chat and coding agent features will be available after a project is assigned.
          </p>

          <div className={styles.accessActions}>
            <a
              className={styles.contactItButton}
              href={APP_CONFIG.AMS_SUPPORT_URL}
              target="_blank"
              rel="noreferrer"
            >
              Contact AMS support
            </a>
            <button className={styles.signoutLink} type="button" onClick={openSignOutConfirm}>
              Sign out
            </button>
          </div>
        </div>
      </div>
    </MainLayout>
  )
}
