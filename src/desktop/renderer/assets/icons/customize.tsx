import type { IconProps } from "./IconBase"

function sizeAttrs(size?: number) {
  return size !== undefined ? { width: size, height: size } : {}
}

export function VerifiedSealIcon({ size, ...props }: IconProps) {
  return (
    <svg {...sizeAttrs(size)} viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path
        d="M8 1.5l1.6 1.1 1.9-.2.7 1.8 1.8.7-.2 1.9L14.9 8l-1.1 1.6.2 1.9-1.8.7-.7 1.8-1.9-.2L8 14.9l-1.6-1.1-1.9.2-.7-1.8-1.8-.7.2-1.9L1.1 8l1.1-1.6-.2-1.9 1.8-.7.7-1.8 1.9.2L8 1.5z"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        d="M5.7 8.1l1.5 1.5 3.2-3.2"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function InfoNoticeIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.3" />
      <path d="M8 7.2v3.6M8 5.1h.01" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

export function StarIcon({ size, ...props }: IconProps) {
  return (
    <svg {...sizeAttrs(size)} viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path
        d="M8 2.2 9.4 5.4l3.4.5-2.5 2.4.6 3.5L8 10.1l-2.9 1.7.6-3.5-2.5-2.4 3.4-.5L8 2.2Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function ConnectorPlugIcon({ size, ...props }: IconProps) {
  return (
    <svg {...sizeAttrs(size)} viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path
        d="M6 2.8v2.6M10 2.8v2.6M4.4 5.4h7.2v2.1a3.6 3.6 0 0 1-7.2 0V5.4ZM8 11.1v2.6"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function CodeSlashIcon({ size, ...props }: IconProps) {
  return (
    <svg {...sizeAttrs(size)} viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path
        d="M5.5 4.5 2.5 8l3 3.5M10.5 4.5l3 3.5-3 3.5M8.8 3.2 7.2 12.8"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
