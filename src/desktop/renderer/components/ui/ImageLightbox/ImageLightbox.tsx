import { useEffect, useRef, useState, type RefObject, type WheelEvent } from "react"
import { createPortal } from "react-dom"
import { CheckIcon, ChevronDownIcon, CloseIcon, DownloadIcon } from "../../../assets/icons"
import { useClickOutside } from "../../../hooks/useClickOutside"
import { toast } from "../../../stores"
import { Tooltip } from "../Tooltip/Tooltip"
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

type ZoomLevel = "fit" | number

const ZOOM_PRESETS: ReadonlyArray<{ label: string; value: ZoomLevel }> = [
  { label: "Fit", value: "fit" },
  { label: "50%", value: 0.5 },
  { label: "75%", value: 0.75 },
  { label: "100%", value: 1 },
  { label: "125%", value: 1.25 },
  { label: "150%", value: 1.5 },
  { label: "200%", value: 2 },
  { label: "300%", value: 3 },
]

const MIN_ZOOM = 0.25
const MAX_ZOOM = 4

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100))
}

function resolveDownloadName(name: string): string {
  const base = name.split(/[\\/]/).filter(Boolean).pop() ?? "image.png"
  return /\.[a-z0-9]+$/i.test(base) ? base : `${base}.png`
}

export function ImageLightbox({ image, onClose, fallbackFocusRef }: ImageLightboxProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const zoomMenuRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)

  const [zoom, setZoom] = useState<ZoomLevel>("fit")
  const [isZoomMenuOpen, setIsZoomMenuOpen] = useState(false)
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null)
  const [fitPercent, setFitPercent] = useState<number | null>(null)

  useClickOutside(zoomMenuRef, () => setIsZoomMenuOpen(false))

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    setZoom("fit")
    setIsZoomMenuOpen(false)
    setNaturalSize(null)
    setFitPercent(null)
  }, [image?.src])

  useEffect(() => {
    if (!image) return

    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const fallbackFocus = fallbackFocusRef?.current
    const frameId = requestAnimationFrame(() => closeButtonRef.current?.focus())

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        event.stopPropagation()
        if (isZoomMenuOpen) {
          setIsZoomMenuOpen(false)
        } else {
          onCloseRef.current()
        }
        return
      }
      if (!(event.ctrlKey || event.metaKey)) return
      if (event.key === "+" || event.key === "=") {
        event.preventDefault()
        setZoom((prev) => clampZoom((prev === "fit" ? (fitPercent ? fitPercent / 100 : 1) : prev) + 0.25))
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault()
        setZoom((prev) => clampZoom((prev === "fit" ? (fitPercent ? fitPercent / 100 : 1) : prev) - 0.25))
      } else if (event.key === "0") {
        event.preventDefault()
        setZoom("fit")
      }
    }

    window.addEventListener("keydown", onKeyDown)
    return () => {
      cancelAnimationFrame(frameId)
      window.removeEventListener("keydown", onKeyDown)
      if (previouslyFocused?.isConnected) {
        previouslyFocused.focus()
      } else {
        fallbackFocus?.focus()
      }
    }
  }, [fallbackFocusRef, fitPercent, image, isZoomMenuOpen])

  if (!image) return null

  const zoomLabel =
    zoom === "fit"
      ? (fitPercent !== null ? `${fitPercent}%` : "Fit")
      : `${Math.round(zoom * 100)}%`

  const updateFitPercent = (natWidth: number, natHeight: number) => {
    const imgEl = imgRef.current
    if (!imgEl || natWidth <= 0 || natHeight <= 0) return
    const rect = imgEl.getBoundingClientRect()
    if (rect.width > 0) {
      setFitPercent(Math.max(1, Math.round((rect.width / natWidth) * 100)))
    }
  }

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!(event.ctrlKey || event.metaKey)) return
    event.preventDefault()
    const delta = event.deltaY < 0 ? 0.15 : -0.15
    setZoom((prev) => clampZoom((prev === "fit" ? (fitPercent ? fitPercent / 100 : 1) : prev) + delta))
  }

  const triggerBlobDownload = (blob: Blob, filename: string) => {
    const blobUrl = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = blobUrl
    link.download = filename
    link.style.display = "none"
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500)
  }

  const handleDownload = async () => {
    const filename = resolveDownloadName(image.name)
    if (window.desktop?.saveImage) {
      try {
        const saved = await window.desktop.saveImage(image.src, filename)
        if (saved.ok || saved.canceled) return
      } catch {
        // Fall through to browser download fallback
      }
    }
    try {
      const response = await fetch(image.src)
      if (response.ok) {
        triggerBlobDownload(await response.blob(), filename)
        return
      }
    } catch {
      // Fallback to canvas export below
    }
    const imgEl = imgRef.current
    if (imgEl && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
      const canvas = document.createElement("canvas")
      canvas.width = imgEl.naturalWidth
      canvas.height = imgEl.naturalHeight
      const ctx = canvas.getContext("2d")
      if (ctx) {
        ctx.drawImage(imgEl, 0, 0)
        canvas.toBlob((blob) => {
          if (blob) {
            triggerBlobDownload(blob, filename)
          } else {
            toast.error("Could not download image.")
          }
        }, "image/png")
        return
      }
    }
    toast.error("Could not download image.")
  }

  const zoomedImageStyle =
    zoom === "fit"
      ? undefined
      : {
          width: naturalSize ? `${Math.round(naturalSize.width * zoom)}px` : `${Math.round(zoom * 100)}%`,
          maxWidth: "none",
          maxHeight: "none",
        }

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
      className={styles.modal}
      data-open="true"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      aria-labelledby="image-lightbox-title"
    >
      <span id="image-lightbox-title" className={styles.srOnly}>
        {image.name}
      </span>

      <div className={styles.floatingControls}>
        <div ref={zoomMenuRef} className={styles.zoomDropdownWrap}>
          <Tooltip content="Zoom" placement="bottom">
            <button
              type="button"
              className={`${styles.zoomTrigger} ${isZoomMenuOpen ? styles.controlActive : ""}`}
              aria-haspopup="menu"
              aria-expanded={isZoomMenuOpen}
              onClick={() => setIsZoomMenuOpen((prev) => !prev)}
            >
              <span>{zoomLabel}</span>
              <ChevronDownIcon size={10} />
            </button>
          </Tooltip>
          {isZoomMenuOpen && (
            <div className={styles.zoomMenu} role="menu" aria-label="Zoom size">
              {ZOOM_PRESETS.map((preset) => {
                const isActive = zoom === preset.value
                return (
                  <button
                    key={preset.label}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isActive}
                    className={`${styles.zoomMenuItem} ${isActive ? styles.zoomMenuItemActive : ""}`}
                    onClick={() => {
                      setZoom(preset.value)
                      setIsZoomMenuOpen(false)
                    }}
                  >
                    <span>{preset.label}</span>
                    {isActive && <CheckIcon size={12} />}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <Tooltip content="Download" placement="bottom">
          <button
            type="button"
            className={styles.circleControlButton}
            aria-label="Download image"
            onClick={() => void handleDownload()}
          >
            <DownloadIcon size={15} />
          </button>
        </Tooltip>

        <Tooltip content="Close" placement="bottom">
          <button
            ref={closeButtonRef}
            type="button"
            className={styles.circleControlButton}
            aria-label="Close image preview"
            onClick={onClose}
          >
            <CloseIcon size={16} />
          </button>
        </Tooltip>
      </div>

      <div
        ref={stageRef}
        className={`${styles.imageStage} ${zoom !== "fit" ? styles.imageStageZoomed : ""}`}
        onWheel={handleWheel}
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose()
        }}
      >
        <img
          ref={imgRef}
          className={styles.image}
          style={zoomedImageStyle}
          src={image.src}
          alt={image.name}
          onLoad={(event) => {
            const img = event.currentTarget
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight })
              requestAnimationFrame(() => updateFitPercent(img.naturalWidth, img.naturalHeight))
            }
          }}
        />
      </div>
    </div>,
    document.body,
  )
}
