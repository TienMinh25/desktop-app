import { useEffect, useRef, type RefObject } from "react"
import { createPortal } from "react-dom"
import styles from "./ImageLightbox.module.scss"

export interface LightboxImage {
  src: string
  name: string
}

interface ImageLightboxProps {
  image: LightboxImage | null
  onClose: () => void
  fallbackFocusRef?: RefObject<HTMLElement | null>
}

export function ImageLightbox({ image, onClose, fallbackFocusRef }: ImageLightboxProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!image) return

    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const fallbackFocus = fallbackFocusRef?.current
    const dialog = dialogRef.current
    if (!dialog) return
    if (!dialog.open) dialog.showModal()
    const frameId = requestAnimationFrame(() => closeButtonRef.current?.focus())

    return () => {
      cancelAnimationFrame(frameId)
      if (dialog.open) dialog.close()
      if (previouslyFocused?.isConnected) {
        previouslyFocused.focus()
      } else {
        fallbackFocus?.focus()
      }
    }
  }, [fallbackFocusRef, image])

  if (!image) return null

  return createPortal(
    <dialog
      ref={dialogRef}
      className={styles.modal}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      onCancel={(event) => {
        event.preventDefault()
        onCloseRef.current()
      }}
      onKeyDownCapture={(event) => {
        if (event.key === "Escape") event.stopPropagation()
      }}
      aria-labelledby="image-lightbox-title"
    >
      <div className={styles.dialog}>
        <div className={styles.header}>
          <span id="image-lightbox-title" className={styles.fileName} title={image.name}>
            {image.name}
          </span>
          <button
            ref={closeButtonRef}
            type="button"
            className={styles.closeButton}
            aria-label="Close image preview"
            onClick={onClose}
          >
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
              <path d="m4 4 10 10M14 4 4 14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className={styles.imageStage}>
          <img className={styles.image} src={image.src} alt={image.name} />
        </div>
      </div>
    </dialog>,
    document.body,
  )
}
