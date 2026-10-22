import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { Info, TriangleAlert, ShieldAlert, CheckCircle2 } from 'lucide-react'
import { cn } from '@/lib/cn'

const alertVariants = cva('relative w-full rounded-lg border p-4 text-sm [&>svg]:size-5 [&>svg]:shrink-0', {
  variants: {
    variant: {
      info: 'border-primary/30 bg-primary-light text-foreground [&>svg]:text-primary',
      warning: 'border-warning/40 bg-warning-light text-warning-foreground [&>svg]:text-warning',
      destructive: 'border-destructive/30 bg-destructive/10 text-foreground [&>svg]:text-destructive',
      success: 'border-success/30 bg-success/10 text-foreground [&>svg]:text-success',
    },
  },
  defaultVariants: { variant: 'info' },
})

const icons = {
  info: Info,
  warning: TriangleAlert,
  destructive: ShieldAlert,
  success: CheckCircle2,
}

export interface AlertProps extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof alertVariants> {
  /** Announce the alert to screen readers when it appears. */
  live?: boolean
}

export function Alert({ className, variant = 'info', live, children, ...props }: AlertProps) {
  const Icon = icons[variant ?? 'info']
  return (
    <div role={live ? 'alert' : undefined} className={cn(alertVariants({ variant }), 'flex items-start gap-3', className)} {...props}>
      <Icon aria-hidden="true" className="mt-0.5" />
      <div className="flex-1">{children}</div>
    </div>
  )
}

export function AlertTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h4 className={cn('font-semibold', className)} {...props} />
}

export function AlertDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('mt-1 text-sm opacity-90', className)} {...props} />
}
