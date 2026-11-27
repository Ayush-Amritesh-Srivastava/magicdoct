import { cn } from '@/lib/cn'

/**
 * MagicDoct brand mark + wordmark, straight from the brand assets in
 * `public/`. The files are tightly cropped (no built-in padding), so the
 * component only needs to pick a height.
 *
 * - `full`  — horizontal lockup (mark + "MagicDoct"). Use on light surfaces.
 * - `mark`  — the square mark alone, for avatars and app icons.
 */
export function Logo({
  className,
  size = 'md',
  variant = 'full',
}: {
  className?: string
  size?: 'sm' | 'md' | 'lg'
  variant?: 'full' | 'mark'
}) {
  const height =
    variant === 'mark'
      ? size === 'sm'
        ? 'size-6'
        : size === 'lg'
          ? 'size-12'
          : 'size-8'
      : size === 'sm'
        ? 'h-6'
        : size === 'lg'
          ? 'h-9'
          : 'h-7'

  return (
    <img
      src={variant === 'mark' ? '/logo-mark.png' : '/logo.png'}
      alt="MagicDoct"
      width={variant === 'mark' ? 568 : 800}
      height={variant === 'mark' ? 568 : 283}
      className={cn('block max-w-full select-none object-contain', height, className)}
    />
  )
}
