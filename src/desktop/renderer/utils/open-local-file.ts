import { DESKTOP_MESSAGES } from "../constants"
import { toast } from "../stores/app/toast.store"
import { usePromptSettingsStore } from "../stores/workspace/prompt-settings.store"

export function openLocalFileWithToast(
  targetPath: string,
  workspacePath?: string | null,
  fallbackDirs?: readonly string[],
): void {
  const resolvedWorkspace =
    workspacePath === undefined ? (usePromptSettingsStore.getState().selectedFolder?.path ?? null) : workspacePath

  const tryOpen = async () => {
    const isAbs = /^(?:[a-zA-Z]:[\\/]|\/|file:\/\/)/i.test(targetPath.trim())
    const candidates: Array<string | null> = []
    if (resolvedWorkspace || isAbs) candidates.push(resolvedWorkspace)
    if (fallbackDirs) {
      for (const dir of fallbackDirs) {
        if (dir && !candidates.includes(dir)) candidates.push(dir)
      }
    }
    if (candidates.length === 0) candidates.push(null)

    let lastResult: { ok: boolean; error?: string } | undefined
    for (const candidateDir of candidates) {
      const result = await window.desktop?.openLocalFile?.(targetPath, candidateDir)
      if (result?.ok) return
      lastResult = result
    }

    toast.error(
      lastResult?.error === "missing"
        ? DESKTOP_MESSAGES.FILES.FILE_NOT_FOUND(targetPath)
        : DESKTOP_MESSAGES.FILES.CANNOT_OPEN_FILE(targetPath),
    )
  }

  void tryOpen().catch(() => {
    toast.error(DESKTOP_MESSAGES.FILES.CANNOT_OPEN_FILE(targetPath))
  })
}
