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
/**
 * How wide the bar must be before secondary actions show their words.
 * "normal" suits a bar of a few actions; "late" a long one (the editor's).
 */
type WordsAt = "normal" | "late"
const WordsContext = React.createContext<WordsAt>("normal")
const SECONDARY_WORDS: Record<WordsAt, string> = {
  normal: "@3xl:block",
  late: "@7xl:block",
}

export function ActionBar({
  label,
  wordsAt = "normal",
  className,
  children,
}: {
  /** What the bar is for, for screen readers ("Actions for Trip"). */
  label: string
  wordsAt?: WordsAt
  className?: string
  children: React.ReactNode
}) {
  return (
    <WordsContext.Provider value={wordsAt}>
      <div className={cn("@container w-full", className)}>
        <div className="no-scrollbar overflow-x-auto">
          <div
            role="toolbar"
            aria-label={label}
            className="group/bar inline-flex min-w-full items-center gap-1 rounded-xl border border-input bg-input/30 p-1 backdrop-blur-[10px] backdrop-grayscale"
          >
            {children}
          </div>
        </div>
      </div>
    </WordsContext.Provider>
  )
}

/** A short label or value inside a bar, centred on the bar's line. */
export function ActionText({
  className,
  children,
  ...rest
}: React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn(
        "shrink-0 px-2 text-[13px] leading-none whitespace-nowrap text-muted-foreground tabular-nums",
        className
      )}
      {...rest}
    >
      {children}
    </span>
  )
}

/**
 * Class names for a slider that sits in a bar: a thin track and a small,
 * solid thumb, so it reads as part of the bar rather than a separate form.
 */
export const barSliderClass =
  "[&_[data-slot=slider-track]]:h-1 [&_[data-slot=slider-track]]:bg-input [&_[data-slot=slider-range]]:bg-foreground/80 [&_[data-slot=slider-thumb]]:size-3.5 [&_[data-slot=slider-thumb]]:border-0 [&_[data-slot=slider-thumb]]:bg-foreground [&_[data-slot=slider-thumb]]:shadow-[0_0_0_3px_rgba(0,0,0,0.35)] [&_[data-slot=slider-thumb]]:hover:ring-2"

/** A thin line between groups of actions, running the bar's full height. */
export function ActionDivider() {
  return (
    <span aria-hidden className="-my-1 w-px shrink-0 self-stretch bg-input" />
  )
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
  /** Always show the word, for a short one that needs it (crop shapes). */
  wordOnly?: boolean
  /** A toggle: true while it is on. */
  pressed?: boolean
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
    wordOnly,
    pressed,
    className,
    children,
    ...rest
  },
  ref
) {
  const wordsAt = React.useContext(WordsContext)
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className={cn(
        "inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-2 rounded-lg px-2 text-sm leading-none font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
        primary
          ? "bg-primary text-primary-foreground hover:bg-primary/90"
          : tone === "danger"
            ? "text-destructive hover:bg-destructive/10"
            : "text-foreground hover:bg-input/50",
        pressed && !primary && "bg-input/70 hover:bg-input/80",
        className
      )}
      {...rest}
    >
      {icon}
      {wordOnly ? (
        <span className="block leading-none">{label}</span>
      ) : (
        !iconOnly && (
          <span
            className={cn(
              "hidden leading-none",
              primary ? "@md:block" : SECONDARY_WORDS[wordsAt]
            )}
          >
            {label}
          </span>
        )
      )}
      {children}
    </button>
  )
})
