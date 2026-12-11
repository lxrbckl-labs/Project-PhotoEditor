import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * A row of actions drawn as one bar, after Project-NotesHannah's ActionBar:
 * every action is an icon, thin lines split the groups, the main action is
 * filled, and it stays on one line at every width. With room the actions
 * carry their words; with less only the main one does; narrower still they
 * are icons (each named for screen readers and on hover). If even that does
 * not fit, the bar scrolls sideways inside itself instead of wrapping.
 *
 * The bar takes the full width of its place, which it measures to decide
 * when words fit.
 */
export function ActionBar({
  label,
  className,
  children,
}: {
  /** What the bar is for, for screen readers ("Actions for Trip"). */
  label: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn("@container w-full", className)}>
      <div className="no-scrollbar overflow-x-auto">
        <div
          role="toolbar"
          aria-label={label}
          className="group/bar inline-flex min-w-full items-center gap-1 rounded-2xl border bg-background/60 p-1 shadow-sm backdrop-blur-md"
        >
          {children}
        </div>
      </div>
    </div>
  )
}

/** A thin line between groups of actions. */
export function ActionDivider() {
  return <span aria-hidden className="mx-0.5 h-6 w-px shrink-0 bg-border" />
}

/** Pushes what follows to the bar's far end. */
export function ActionSpacer() {
  return <span aria-hidden className="ml-auto" />
}

type ActionButtonProps = Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  "children"
> & {
  icon: React.ReactNode
  /** The action's name: its word when there is room, always its accessible name and hover text. */
  label: string
  /** The main action: filled, and the last to lose its word. */
  primary?: boolean
  tone?: "default" | "danger"
  /** Never show the word, for an icon that says it all (a back arrow). */
  iconOnly?: boolean
  /** Extra content after the word, such as a count. */
  children?: React.ReactNode
}

export const ActionButton = React.forwardRef<
  HTMLButtonElement,
  ActionButtonProps
>(function ActionButton(
  {
    icon,
    label,
    primary,
    tone = "default",
    iconOnly,
    className,
    children,
    ...rest
  },
  ref
) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex h-9 min-w-9 shrink-0 items-center justify-center gap-2 rounded-xl px-2.5 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
        primary
          ? "bg-primary text-primary-foreground hover:bg-primary/90"
          : tone === "danger"
            ? "text-destructive hover:bg-destructive/10"
            : "text-foreground hover:bg-muted",
        className
      )}
      {...rest}
    >
      {icon}
      {!iconOnly && (
        <span className={cn("hidden", primary ? "@md:inline" : "@3xl:inline")}>
          {label}
        </span>
      )}
      {children}
    </button>
  )
})
