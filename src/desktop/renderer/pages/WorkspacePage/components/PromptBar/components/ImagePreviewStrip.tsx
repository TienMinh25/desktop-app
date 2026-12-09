import type { PromptImageAttachment } from "../../../../../../../contracts/commands"
import type { LightboxImage } from "../../../../../components/ui/ImageLightbox/ImageLightbox"
import styles from "../PromptBar.module.scss"

interface ImagePreviewStripProps {
  images: readonly PromptImageAttachment[]
  onPreview: (image: LightboxImage) => void
  onRemove: (index: number) => void
}

export function ImagePreviewStrip({ images, onPreview, onRemove }: ImagePreviewStripProps) {
  if (images.length === 0) return null

  return (
    <div className={styles.imagePreviewStrip} aria-label="Attached images">
      {images.map((img, idx) => (
        <div key={`${img.name}-${idx}`} className={styles.imagePreviewItem}>
          <button
            type="button"
            className={styles.imagePreviewThumbButton}
            aria-label={`Open ${img.name} image preview`}
            onClick={() => onPreview({ src: img.dataUrl, name: img.name })}
          >
            <img src={img.dataUrl} alt={img.name} className={styles.imagePreviewThumb} />
          </button>
          <button
            type="button"
            className={styles.imagePreviewRemove}
            aria-label={`Remove ${img.name}`}
            onClick={() => onRemove(idx)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  )
}
