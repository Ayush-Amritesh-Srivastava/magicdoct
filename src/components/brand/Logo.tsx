import { Activity } from 'lucide-react'
import { cn } from '@/lib/cn'

/**
 * MagicDoct brand mark + wordmark.
 */
export function Logo({ className, size = 'md' }: { className?: string; size?: 'sm' | 'md' | 'lg' }) {
  const box = size === 'sm' ? 'size-8 rounded-lg' : size === 'lg' ? 'size-12 rounded-xl' : 'size-10 rounded-xl'
  const text = size === 'sm' ? 'text-lg' : size === 'lg' ? 'text-2xl' : 'text-xl'
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <span className={cn('flex items-center justify-center bg-primary text-primary-foreground shadow-sm', box)}>
        <Activity className={size === 'lg' ? 'size-7' : 'size-5'} aria-hidden="true" />
      </span>
      <span className={cn('font-bold tracking-tight text-foreground', text)}>
        Magic<span className="text-primary">Doct</span>
      </span>
    </span>
  )
}
