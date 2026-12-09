import type { IconProps } from "./IconBase"

function sizeAttrs(size?: number) {
  return size !== undefined ? { width: size, height: size } : {}
}

export function MacCloseIcon({ size, ...props }: IconProps) {
  return (
    <svg {...sizeAttrs(size)} viewBox="0 0 12 12" fill="none" aria-hidden="true" {...props}>
      <path d="M3 3l6 6m0-6l-6 6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}

export function MacMinimizeIcon({ size, ...props }: IconProps) {
  return (
    <svg {...sizeAttrs(size)} viewBox="0 0 12 12" fill="none" aria-hidden="true" {...props}>
      <path d="M2.5 6h7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}

export function MacMaximizeIcon({ size, ...props }: IconProps) {
  return (
    <svg {...sizeAttrs(size)} viewBox="0 0 12 12" fill="none" aria-hidden="true" {...props}>
      <path
        d="M3.5 3.5l5 5m0-5v5h-5"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function WinMinimizeIcon({ size, ...props }: IconProps) {
  return (
    <svg {...sizeAttrs(size)} viewBox="0 0 10 10" fill="none" aria-hidden="true" {...props}>
      <path d="M1 5h8" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  )
}

export function WinMaximizeIcon({ size, ...props }: IconProps) {
  return (
    <svg {...sizeAttrs(size)} viewBox="0 0 10 10" fill="none" aria-hidden="true" {...props}>
      <rect x="1.5" y="1.5" width="7" height="7" rx="1" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  )
}

export function WinRestoreIcon({ size, ...props }: IconProps) {
  return (
    <svg {...sizeAttrs(size)} viewBox="0 0 10 10" fill="none" aria-hidden="true" {...props}>
      <rect x="1.5" y="3" width="5.5" height="5.5" rx="0.9" stroke="currentColor" strokeWidth="1.1" />
      <path
        d="M3.5 3V2.2A0.7 0.7 0 0 1 4.2 1.5h3.6a0.7 0.7 0 0 1 0.7 0.7v3.6a0.7 0.7 0 0 1-0.7 0.7H7"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function WinCloseIcon({ size, ...props }: IconProps) {
  return (
    <svg {...sizeAttrs(size)} viewBox="0 0 10 10" fill="none" aria-hidden="true" {...props}>
      <path d="m2 2 6 6m0-6L2 8" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  )
}

export function SidebarToggleIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <rect x="2" y="2.5" width="12" height="11" rx="2" stroke="currentColor" strokeWidth="1.3" />
      <path d="M6 2.5v11" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  )
}

export function HomeIcon({ size, filled = false, ...props }: IconProps & { filled?: boolean }) {
  return (
    <svg {...sizeAttrs(size)} viewBox="0 0 20 20" fill="none" aria-hidden="true" {...props}>
      <path
        d="M3.2 8.7 10 3.2l6.8 5.5v7.1a1.2 1.2 0 0 1-1.2 1.2h-3.4v-4.6a1.2 1.2 0 0 0-1.2-1.2H9a1.2 1.2 0 0 0-1.2 1.2V17H4.4a1.2 1.2 0 0 1-1.2-1.2V8.7Z"
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function PlugIcon({ size, ...props }: IconProps) {
  return (
    <svg {...sizeAttrs(size)} viewBox="0 0 20 20" fill="none" aria-hidden="true" {...props}>
      <path
        d="M7.5 3.5v3.2M12.5 3.5v3.2M5.5 6.7h9v2.6a4.5 4.5 0 0 1-9 0V6.7ZM10 13.8v3.2"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function UpdateCircleIcon({ size, ...props }: IconProps) {
  return (
    <svg {...sizeAttrs(size)} viewBox="0 0 20 20" fill="none" aria-hidden="true" {...props}>
      <circle cx="10" cy="10" r="7.2" stroke="currentColor" strokeWidth="1.45" />
      <path
        d="M10 6.4v6.2m0 0-2.4-2.4m2.4 2.4 2.4-2.4"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function SunIcon({ size, ...props }: IconProps) {
  return (
    <svg {...sizeAttrs(size)} viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <circle cx="8" cy="8" r="2.6" stroke="currentColor" strokeWidth="1.2" />
      <path
        d="M8 1.5v1.3M8 13.2v1.3M1.5 8h1.3m10.4 0h1.3M3.4 3.4l.95.95m7.3 7.3.95.95m0-9.2-.95.95m-7.3 7.3-.95.95"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function MoonIcon({ size, ...props }: IconProps) {
  return (
    <svg {...sizeAttrs(size)} viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path
        d="M13.5 10.2A5.8 5.8 0 0 1 5.8 2.5 5.8 5.8 0 1 0 13.5 10.2Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function LogoutIcon({ size, ...props }: IconProps) {
  return (
    <svg {...sizeAttrs(size)} viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path
        d="M6 3H3.5A1.5 1.5 0 0 0 2 4.5v7A1.5 1.5 0 0 0 3.5 13H6M10 11l3-3-3-3m3 3H6"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function CloudIcon({ size, ...props }: IconProps) {
  return (
    <svg
      {...sizeAttrs(size)}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
      {...props}
    >
      <path
        d="M6.5 18C4 18 2 16 2 13.5C2 11.2 3.6 9.3 5.8 9C6.4 5.6 9.4 3 13 3C17.1 3 20.5 6.1 20.9 10.1C21.6 10.6 22 11.5 22 12.5C22 14.4 20.4 16 18.5 16H18"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M9 13l2-2-2-2M15 13l-2-2 2-2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function FolderAlertIcon({ size = 24, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      aria-hidden="true"
      {...props}
    >
      <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2.2h6.5A2.5 2.5 0 0 1 21 9.7v7.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z" />
      <path d="M12 11v4m0 2h.01" strokeLinecap="round" />
    </svg>
  )
}

export function TextLinesIcon({ size = 14, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <path d="M2 4h12M2 8h8M2 12h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

export function GridSquaresIcon({ size = 14, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" {...props}>
      <rect x="2" y="2" width="5.5" height="5.5" rx="1.5" stroke="currentColor" strokeWidth="1.4" />
      <rect x="8.5" y="2" width="5.5" height="5.5" rx="1.5" stroke="currentColor" strokeWidth="1.4" />
      <rect x="2" y="8.5" width="5.5" height="5.5" rx="1.5" stroke="currentColor" strokeWidth="1.4" />
      <rect x="8.5" y="8.5" width="5.5" height="5.5" rx="1.5" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  )
}
