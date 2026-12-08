import * as React from 'react'
import { useAtomValue } from 'jotai'
import { themeStyleAtom } from '@/atoms/theme'
import { Bot, MessageSquare } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useConversationMode } from '@/contexts/conversation-mode'

export function ConversationModeSwitcher({ disabled = false }: { disabled?: boolean }): React.ReactElement | null {
  const themeStyle = useAtomValue(themeStyleAtom)
  const { mode, embedded, canSwitch, changeMode } = useConversationMode()
  if (!canSwitch) return null
  return (
    <div className="relative flex rounded-xl bg-muted/60 p-1" role="group" aria-label="会话模式">
      <div className={cn(
        'pointer-events-none absolute top-1 bottom-1 w-[calc(50%-4px)] rounded-lg bg-background shadow-sm transition-transform duration-300 ease-in-out',
        mode === 'agent' ? 'translate-x-0' : 'translate-x-full',
      )} />
      {(['agent', 'chat'] as const).map((target) => (
        <button
          key={target}
          type="button"
          disabled={disabled}
          style={mode === target && themeStyle === 'forest-light' ? { color: '#4a7858' } : undefined}
          aria-pressed={mode === target}
          onClick={() => { if (target !== mode) changeMode(target) }}
          className={cn(
            'relative z-[1] flex items-center gap-1.5 rounded-lg px-5 py-1.5 text-[13px] font-medium transition-colors disabled:opacity-50',
            mode === target ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {target === 'agent' ? <Bot size={15} /> : <MessageSquare size={15} />}
          {target === 'agent' ? 'Agent' : embedded ? 'Chat 问答' : 'Chat'}
        </button>
      ))}
    </div>
  )
}
