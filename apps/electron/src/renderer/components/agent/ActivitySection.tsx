import * as React from 'react'
import { ChevronRight } from 'lucide-react'

/** 活动面板共用原有折叠、键盘焦点和分隔样式。 */
export function ActivitySection({ title, count = '', children }: {
  title: string
  count?: string
  children: React.ReactNode
}): React.ReactElement {
  return (
    <details open className="group/activity-section border-b border-border/50 pb-4 last:border-0">
      <summary className="flex cursor-pointer list-none items-center gap-2 py-3 text-[13px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3.5 text-muted-foreground transition-transform group-open/activity-section:rotate-90 motion-reduce:transition-none" aria-hidden="true" />
        <span className="flex-1">{title}</span>
        <span className="text-[11px] font-normal text-muted-foreground tabular-nums">{count}</span>
      </summary>
      {children}
    </details>
  )
}
