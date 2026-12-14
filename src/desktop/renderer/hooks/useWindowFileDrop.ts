import { useEffect, useRef, useState } from "react"

export function useWindowFileDrop(
  disabled: boolean,
  onFilesDropped: (files: File[]) => void,
): boolean {
  const [isDraggingOver, setIsDraggingOver] = useState(false)
  const dragDepthRef = useRef(0)
  const onFilesDroppedRef = useRef(onFilesDropped)

  useEffect(() => {
    onFilesDroppedRef.current = onFilesDropped
  })

  useEffect(() => {
    if (disabled) {
      dragDepthRef.current = 0
      setIsDraggingOver(false)
      return
    }
    const hasFiles = (dt: DataTransfer | null) => Boolean(dt?.types?.includes("Files"))

    const onDragEnter = (event: globalThis.DragEvent) => {
      if (!hasFiles(event.dataTransfer)) return
      event.preventDefault()
      dragDepthRef.current += 1
      setIsDraggingOver(true)
    }
    const onDragOver = (event: globalThis.DragEvent) => {
      if (!hasFiles(event.dataTransfer)) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy"
    }
    const onDragLeave = (event: globalThis.DragEvent) => {
      if (!hasFiles(event.dataTransfer)) return
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
      if (dragDepthRef.current === 0) {
        setIsDraggingOver(false)
      }
    }
    const onDrop = (event: globalThis.DragEvent) => {
      const files = Array.from(event.dataTransfer?.files ?? [])
      dragDepthRef.current = 0
      setIsDraggingOver(false)
      if (files.length === 0) return
      event.preventDefault()
      onFilesDroppedRef.current(files)
    }

    window.addEventListener("dragenter", onDragEnter)
    window.addEventListener("dragover", onDragOver)
    window.addEventListener("dragleave", onDragLeave)
    window.addEventListener("drop", onDrop)
    return () => {
      window.removeEventListener("dragenter", onDragEnter)
      window.removeEventListener("dragover", onDragOver)
      window.removeEventListener("dragleave", onDragLeave)
      window.removeEventListener("drop", onDrop)
    }
  }, [disabled])

  return isDraggingOver
}
