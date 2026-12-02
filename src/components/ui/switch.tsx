import * as React from "react"
import { cn } from "@/lib/cn"

/** Read the current theme straight off <html data-theme>. */
function readTheme(): boolean {
  if (typeof document === "undefined") return false
  return document.documentElement.getAttribute("data-theme") === "dark"
}

export interface SwitchProps {
  /** Controlled checked state. Omit to let the switch manage itself. */
  checked?: boolean
  /** Initial checked state for an uncontrolled switch. Falls back to the
   *  current html[data-theme] value, so theme toggles start in sync. */
  defaultChecked?: boolean
  /** Called with the new checked value whenever the user toggles. */
  onChange?: (checked: boolean) => void
  /** Alias of onChange. */
  onCheckedChange?: (checked: boolean) => void
  /** Label rendered on the left (off side). */
  offLabel?: React.ReactNode
  /** Label rendered on the right (on side). */
  onLabel?: React.ReactNode
  /** Extra classes for the wrapping row. */
  className?: string
  disabled?: boolean
  id?: string
  "aria-label"?: string
}

/**
 * Gradient toggle switch.
 *
 * The track carries a gradient that changes with the active theme
 * (clinical sky-blue in light mode, medical teal in dark mode) via the
 * `dark:` variant, which this project maps to html[data-theme="dark"].
 *
 * When used as a theme toggle, omit `checked`: the switch reads
 * html[data-theme] on mount and stays in sync if the attribute changes.
 */
const Switch = React.forwardRef<HTMLButtonElement, SwitchProps>(
  (
    {
      checked,
      defaultChecked,
      onChange,
      onCheckedChange,
      offLabel = "Off",
      onLabel = "On",
      className,
      disabled,
      id,
      "aria-label": ariaLabel,
    },
    ref,
  ) => {
    const isControlled = checked !== undefined
    const [uncontrolled, setUncontrolled] = React.useState<boolean>(
      () => defaultChecked ?? readTheme(),
    )
    const value = isControlled ? checked : uncontrolled

    // Uncontrolled switches follow the DOM attribute so the thumb never
    // drifts out of sync when another control flips the theme.
    React.useEffect(() => {
      if (isControlled || typeof MutationObserver === "undefined") return
      const html = document.documentElement
      const sync = () => setUncontrolled(readTheme())
      sync()
      const observer = new MutationObserver(sync)
      observer.observe(html, { attributes: true, attributeFilter: ["data-theme"] })
      return () => observer.disconnect()
    }, [isControlled])

    const toggle = () => {
      if (disabled) return
      const next = !value
      if (!isControlled) setUncontrolled(next)
      onChange?.(next)
      onCheckedChange?.(next)
    }

    return (
      <div className={cn("inline-flex select-none items-center gap-2", className)}>
        <span className="cursor-pointer text-sm text-muted-foreground" onClick={toggle}>
          {offLabel}
        </span>

        <button
          ref={ref}
          id={id}
          type="button"
          role="switch"
          aria-checked={value}
          aria-label={ariaLabel}
          disabled={disabled}
          onClick={toggle}
          className={cn(
            "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-300 ease-out",
            value
              ? "border-transparent bg-gradient-to-r from-sky-500 via-blue-600 to-indigo-600 dark:from-teal-400 dark:via-cyan-500 dark:to-blue-500"
              : "border-slate-300 bg-slate-200 dark:border-slate-600 dark:bg-slate-700",
            "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            disabled && "cursor-not-allowed opacity-50",
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              "absolute left-0.5 top-0.5 size-5 rounded-full bg-white shadow-sm transition-transform duration-300 ease-out",
              value ? "translate-x-5" : "translate-x-0",
            )}
          />
        </button>

        <span className="cursor-pointer text-sm text-muted-foreground" onClick={toggle}>
          {onLabel}
        </span>
      </div>
    )
  },
)

Switch.displayName = "Switch"

export { Switch }
