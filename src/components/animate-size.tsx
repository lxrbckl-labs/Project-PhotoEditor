import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * Grows and shrinks smoothly to fit what is inside it, instead of jumping:
 * opening a folder, a row of images arriving, a name turning into a text
 * box. It measures its content and animates its own height, width or both
 * to match. Content is clipped only while the size is moving, so shadows
 * and lifted folders are not cut off at rest. People who ask for less
 * motion get the new size at once.
 */
export function AnimateSize({
  axis = "height",
  duration = 320,
  className,
  innerClassName,
  children,
}: {
  axis?: "height" | "width" | "both"
  duration?: number
  className?: string
  innerClassName?: string
  children: React.ReactNode
}) {
  const innerRef = React.useRef<HTMLDivElement>(null)
  const [size, setSize] = React.useState<{ w: number; h: number } | null>(null)
  const [moving, setMoving] = React.useState(false)
  const sizeRef = React.useRef<{ w: number; h: number } | null>(null)

  React.useLayoutEffect(() => {
    const inner = innerRef.current
    if (!inner) return
    let settle: ReturnType<typeof setTimeout> | undefined
    const observer = new ResizeObserver(([entry]) => {
      const box = entry.borderBoxSize?.[0]
      const next = {
        w: box ? box.inlineSize : inner.offsetWidth,
        h: box ? box.blockSize : inner.offsetHeight,
      }
      const current = sizeRef.current
      if (current && current.w === next.w && current.h === next.h) return
      sizeRef.current = next
      setSize(next)
      // The first measurement just settles; later ones animate. Clipping
      // stops when the transition ends, or after it at the latest.
      if (!current) return
      setMoving(true)
      clearTimeout(settle)
      settle = setTimeout(() => setMoving(false), duration + 80)
    })
    observer.observe(inner)
    return () => {
      observer.disconnect()
      clearTimeout(settle)
    }
  }, [duration])

  const animateHeight = axis !== "width"
  const animateWidth = axis !== "height"
  const easing = "cubic-bezier(0.22, 1, 0.36, 1)"

  return (
    <div
      className={cn(
        "motion-reduce:transition-none",
        moving && "overflow-hidden",
        animateWidth && "inline-block max-w-full align-middle",
        className
      )}
      style={{
        height: animateHeight && size ? size.h : undefined,
        width: animateWidth && size ? size.w : undefined,
        transition: [
          animateHeight && `height ${duration}ms ${easing}`,
          animateWidth && `width ${duration}ms ${easing}`,
        ]
          .filter(Boolean)
          .join(", "),
      }}
      onTransitionEnd={(event) => {
        if (event.target === event.currentTarget) setMoving(false)
      }}
    >
      <div
        ref={innerRef}
        className={cn(animateWidth && "w-max", innerClassName)}
      >
        {children}
      </div>
    </div>
  )
}
