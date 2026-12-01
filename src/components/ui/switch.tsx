import * as React from "react"
import { cn } from "@/lib/cn"

export interface SwitchProps
  extends React.InputHTMLAttributes<HTMLInputElement> {
  /** Label text shown when switch is off */
  offLabel?: React.ReactNode
  /** Label text shown when switch is on */
  onLabel?: React.ReactNode
  /** Whether the switch is checked (on) */
  checked?: boolean
  /** Callback when switch state changes */
  onChange?: React.ChangeEventHandler<HTMLInputElement>
  /** Default checked state */
  defaultChecked?: boolean
}

/**
 * A beautifully crafted toggle switch with colors that adapt to light/dark theme.
 * Uses Tailwind's `dark:` prefix based on `html[data-theme]` for automatic theme switching,
 * matching the MagicDoct clinical blue aesthetic without custom JavaScript theme detection.
 */
const Switch = React.forwardRef<
  HTMLInputElement,
  SwitchProps
>(({ offLabel = <span className="text-sm">Off</span>, onLabel = <span className="text-sm">On</span>, checked: isChecked = false, onChange, defaultChecked, ...props }, ref) => {
  const [localChecked, setLocalChecked] = React.useState<boolean>(() => {
    if (defaultChecked !== undefined) return defaultChecked
    return isChecked
  })

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setLocalChecked(e.target.checked)
    onChange?.(e)
  }

  return (
    <div className="relative inline-flex items-center gap-2 cursor-select-none -select-none overflow-hidden">
      {/* Background track with theme-aware styling via Tailwind dark: prefix */}
      <div
        className={cn(
          "flex shrink-0 items-center justify-center w-11 h-5 bg-white rounded-full border border-slate-300 shadow-sm shadow-sm",
          "dark:bg-slate-800 dark:border-slate-700",
        )}
      >
        {/* Thumb with theme-adaptive background via Tailwind dark: prefix */}
        <div
          className={cn(
            "absolute top-0 left-0 w-5 h-5 bg-white rounded-full border border-slate-300 shadow-sm transition-transform duration-300 ease-out",
            "bg-white dark:bg-slate-900 dark:border-slate-800",
            "shadow-[0_2px_4px_rgba(0,0,0,0.1)]",
            `translate-x-${localChecked ? "6" : "0"}`,
            "transition-colors duration-300 ease-out",
          )}
        />
      </div>

      {/* Input hidden under the track */}
      <input
        type="checkbox"
        className="peer w-0 h-0"
        checked={localChecked}
        onChange={handleChange}
        ref={ref}
        {...props}
      />

      {/* Labels */}
      <span className="text-sm text-slate-600 select-none">{offLabel}</span>
      <span className="text-sm text-slate-600 select-none ml-2">{onLabel}</span>
    </div>
  )
})

Switch.displayName = "Switch"

export { Switch }