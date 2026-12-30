import * as React from 'react'
import { Brain } from 'lucide-react'
import type { AgentThinkingLevel, ReasoningCapability } from '@proma/shared'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

/** 输入工具栏内联尺寸：与发送按钮的 32px hover 背景对齐。 */
const triggerBaseClass =
  'h-8 min-w-10 shrink-0 gap-1 rounded-md px-2 text-xs font-medium text-foreground/60 hover:bg-muted/50 hover:text-foreground data-[state=open]:bg-muted/50 data-[state=open]:text-foreground'

/** 各思考档位的中短标签，供档位菜单与触发器复用。 */
const THINKING_LEVEL_SHORT_LABELS: Record<AgentThinkingLevel, string> = {
  off: '关闭',
  minimal: '最小',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最大',
}

interface ThinkingLevelSwitcherProps {
  /** 当前模型的 reasoning capability；为空时组件不渲染。 */
  capability: ReasoningCapability | undefined
  /** 当前生效的思考档位。 */
  level: AgentThinkingLevel
  onChange: (level: AgentThinkingLevel) => void
  className?: string
  disabled?: boolean
  /** 在模型选择 Popover 内以紧凑选项行展示。 */
  embedded?: boolean
}

/**
 * 思考模型档位切换器：按 capability.levels 渲染 off~max 档位下拉菜单，
 * 当前档位高亮。用于替代输入框上的思考模式图标入口（AgentThinkingPopover）。
 */
export function ThinkingLevelSwitcher({
  capability,
  level,
  onChange,
  className,
  disabled = false,
  embedded = false,
}: ThinkingLevelSwitcherProps): React.ReactElement | null {
  const levels = React.useMemo(
    () => capability?.levels ?? [],
    [capability],
  )
  const effectiveLevel = levels.includes(level) ? level : levels[0]

  // capability 缺失或没有任何可用档位时不渲染，避免留下死按钮。
  if (!capability || levels.length === 0 || !effectiveLevel) return null

  const isActive = effectiveLevel !== 'off'

  if (embedded) {
    return (
      <div className="border-t border-border/60 px-3 py-2.5" aria-label="思考程度">
        <div className="mb-1.5 flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <Brain className="size-3.5" />
          <span>思考程度</span>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {levels.map((candidate) => (
            <button
              key={candidate}
              type="button"
              disabled={disabled}
              aria-pressed={candidate === effectiveLevel}
              onClick={() => onChange(candidate)}
              className={cn(
                'rounded-md px-2 py-1.5 text-xs transition-colors',
                candidate === effectiveLevel
                  ? 'bg-primary/10 text-primary ring-1 ring-primary/30'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              {THINKING_LEVEL_SHORT_LABELS[candidate]}
            </button>
          ))}
        </div>
      </div>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className={cn(triggerBaseClass, isActive && 'text-primary', className)}
          disabled={disabled}
          aria-label="思考档位"
        >
          <Brain className="size-3.5" />
          <span>{THINKING_LEVEL_SHORT_LABELS[effectiveLevel]}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" className="min-w-28">
        {levels.map((candidate) => (
          <DropdownMenuCheckboxItem
            key={candidate}
            checked={candidate === effectiveLevel}
            onCheckedChange={() => onChange(candidate)}
            className="text-xs"
          >
            {THINKING_LEVEL_SHORT_LABELS[candidate]}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
