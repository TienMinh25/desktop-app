import { useCallback, useRef, useState } from "react"
import type { PromptImageAttachment } from "../../../../../../../contracts/commands"
import { DESKTOP_MESSAGES, PROMPT_IMAGE_CONFIG } from "../../../../../constants"
import { toast, useProjectStore } from "../../../../../stores"
import { ImageResizeError, resizeImageFile } from "../../../../../utils/image-resize"

interface UseImageAttachmentsOptions {
  draftGenerationRef: React.RefObject<number>
  isCreatingSessionRef: React.RefObject<boolean>
  onImagesChanged: (next: PromptImageAttachment[]) => void
}

export function useImageAttachments({
  draftGenerationRef,
  isCreatingSessionRef,
  onImagesChanged,
}: UseImageAttachmentsOptions) {
  const [pastedImages, setPastedImages] = useState<PromptImageAttachment[]>([])
  const [pendingImageCount, setPendingImageCount] = useState(0)
  const pastedImagesRef = useRef<PromptImageAttachment[]>([])
  const pendingImageCountRef = useRef(0)
  const imageResizeQueueRef = useRef<Promise<void>>(Promise.resolve())

  const setImagesDirect = useCallback((next: PromptImageAttachment[]) => {
    pastedImagesRef.current = next
    setPastedImages(next)
  }, [])

  const updatePastedImages = useCallback(
    (update: (current: PromptImageAttachment[]) => PromptImageAttachment[]) => {
      const next = update(pastedImagesRef.current)
      pastedImagesRef.current = next
      setPastedImages(next)
      onImagesChanged(next)
    },
    [onImagesChanged],
  )

  const enqueueImageFiles = useCallback(
    (imageFiles: File[]) => {
      if (imageFiles.length === 0) return
      if (isCreatingSessionRef.current) {
        toast.error(DESKTOP_MESSAGES.FILES.WAIT_NEW_CHAT_IMAGE)
        return
      }
      const remaining = PROMPT_IMAGE_CONFIG.MAX_PASTED_IMAGES - pastedImagesRef.current.length - pendingImageCountRef.current
      if (remaining <= 0) {
        toast.error(DESKTOP_MESSAGES.FILES.MAX_IMAGES_REACHED(PROMPT_IMAGE_CONFIG.MAX_PASTED_IMAGES))
        return
      }
      const filesToProcess = imageFiles.slice(0, remaining)
      const pasteDraftGeneration = draftGenerationRef.current
      const pasteProjectId = useProjectStore.getState().selectedProjectId
      const pasteSessionId = useProjectStore.getState().activeSessionId
      pendingImageCountRef.current += filesToProcess.length
      setPendingImageCount(pendingImageCountRef.current)

      imageResizeQueueRef.current = imageResizeQueueRef.current
        .then(async () => {
          const nextAttachments: PromptImageAttachment[] = []
          for (const file of filesToProcess) {
            if (!PROMPT_IMAGE_CONFIG.SUPPORTED_MIMES.has(file.type)) {
              toast.error(DESKTOP_MESSAGES.FILES.UNSUPPORTED_IMAGE_FORMAT(file.type || "unknown"))
              continue
            }
            if (file.size > PROMPT_IMAGE_CONFIG.MAX_INPUT_IMAGE_BYTES) {
              toast.error(DESKTOP_MESSAGES.FILES.FILE_TOO_LARGE)
              continue
            }
            try {
              nextAttachments.push(await resizeImageFile(file))
            } catch (error) {
              toast.error(error instanceof ImageResizeError ? error.message : DESKTOP_MESSAGES.FILES.IMAGE_RESIZE_FAILED)
            }
          }
          const projectState = useProjectStore.getState()
          const isSameDraft =
            draftGenerationRef.current === pasteDraftGeneration &&
            projectState.selectedProjectId === pasteProjectId &&
            projectState.activeSessionId === pasteSessionId
          if (nextAttachments.length > 0 && isSameDraft) {
            updatePastedImages((current) =>
              [...current, ...nextAttachments].slice(0, PROMPT_IMAGE_CONFIG.MAX_PASTED_IMAGES),
            )
          }
        })
        .catch(() => {
          toast.error(DESKTOP_MESSAGES.FILES.IMAGE_RESIZE_FAILED)
        })
        .finally(() => {
          pendingImageCountRef.current = Math.max(0, pendingImageCountRef.current - filesToProcess.length)
          setPendingImageCount(pendingImageCountRef.current)
        })
    },
    [draftGenerationRef, isCreatingSessionRef, updatePastedImages],
  )

  return {
    pastedImages,
    pastedImagesRef,
    pendingImageCount,
    pendingImageCountRef,
    setImagesDirect,
    updatePastedImages,
    enqueueImageFiles,
  }
}
