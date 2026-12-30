import * as React from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import { selectAtom } from 'jotai/utils'
import { toast } from 'sonner'
import { AgentView } from './AgentView'
import { ChatView } from '@/components/chat/ChatView'
import { ConversationModeProvider } from '@/contexts/conversation-mode'
import { ConversationModeSwitcher } from '@/components/welcome/ConversationModeSwitcher'
import { sideChatModeMapAtom, switchSideChatModeAtom } from '@/atoms/side-chat-atoms'
import { agentSessionStreamingStateAtomFamily } from '@/atoms/agent-atoms'
import { streamingStatesAtom } from '@/atoms/chat-atoms'
import { rememberStopGenerationTarget } from '@/lib/stop-generation-target'
import type { AppMode } from '@/atoms/app-mode'

/** 同一个侧边标签内切换运行时，不修改主应用模式或主会话选择。 */
export function SideChatView({ sessionId }: { sessionId: string }): React.ReactElement {
  const modes = useAtomValue(sideChatModeMapAtom)
  const state = modes.get(sessionId)
  const mode = state?.mode ?? 'agent'
  const conversationId = state?.conversationId
  const switchMode = useSetAtom(switchSideChatModeAtom)
  const rootRef = React.useRef<HTMLDivElement>(null)
  const [switching, setSwitching] = React.useState(false)
  const runningAtom = React.useMemo(() => selectAtom(
    agentSessionStreamingStateAtomFamily(sessionId), (stream) => stream?.running ?? false,
  ), [sessionId])
  const chatRunningAtom = React.useMemo(() => selectAtom(
    streamingStatesAtom, (streams) => conversationId ? streams.get(conversationId)?.streaming ?? false : false,
  ), [conversationId])
  const agentRunning = useAtomValue(runningAtom)
  const chatRunning = useAtomValue(chatRunningAtom)

  const changeMode = React.useCallback(async (target: AppMode): Promise<void> => {
    if (target === mode || switching || agentRunning || chatRunning) return
    setSwitching(true)
    try {
      await switchMode({ sessionId, mode: target })
    } catch (error) {
      console.error('[侧边聊天] 切换模式失败:', error)
      toast.error('切换侧边聊天失败，请重试')
    } finally {
      setSwitching(false)
    }
  }, [agentRunning, chatRunning, mode, sessionId, switchMode, switching])
  const scope = React.useMemo(() => ({ mode, onModeChange: (target: AppMode) => { void changeMode(target) } }), [changeMode, mode])

  React.useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const toggle = (): void => { void changeMode(mode === 'agent' ? 'chat' : 'agent') }
    root.addEventListener('proma:toggle-side-chat-mode', toggle)
    return () => root.removeEventListener('proma:toggle-side-chat-mode', toggle)
  }, [changeMode, mode])

  React.useEffect(() => {
    rememberStopGenerationTarget(mode === 'chat' && conversationId
      ? { kind: 'chat', sessionId: conversationId }
      : { kind: 'agent', sessionId })
  }, [conversationId, mode, sessionId])

  return (
    <ConversationModeProvider value={scope}>
      <div ref={rootRef} className="flex min-h-0 flex-1 flex-col overflow-hidden" data-side-chat-id={sessionId}>
        <div className="flex shrink-0 justify-center border-b px-2 py-2" title={agentRunning || chatRunning ? '回复结束后可切换模式' : '只切换当前侧边聊天'}>
          <ConversationModeSwitcher disabled={switching || agentRunning || chatRunning} />
        </div>
        {/* 已打开的两种视图保持挂载，来回切换不丢尚未发送的文本或附件。 */}
        <div className={mode === 'agent' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
          <AgentView key={sessionId} sessionId={sessionId} embedded />
        </div>
        {conversationId && <div className={mode === 'chat' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
          <ChatView key={conversationId} conversationId={conversationId} embedded />
        </div>}
      </div>
    </ConversationModeProvider>
  )
}
