import type { JSX } from 'preact'

export interface SkeletonProps extends Omit<JSX.HTMLAttributes<HTMLDivElement>, 'style'> {
  width?: string | number
  height?: string | number
  style?: JSX.CSSProperties
}

export function Skeleton({ className = '', style, width, height, ...props }: SkeletonProps) {
  return (
    <div
      aria-busy="true"
      aria-live="polite"
      className={`bg-surface-raised animate-pulse rounded-lg ${className}`.trim()}
      style={{
        width,
        height,
        ...style,
      }}
      {...props}
    />
  )
}
