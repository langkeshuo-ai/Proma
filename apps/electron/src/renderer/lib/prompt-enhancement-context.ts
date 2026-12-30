import { PROMPT_ENHANCEMENT_CONTEXT_MAX_CHARS } from '@proma/shared'
import type { ChatMessage, SDKAssistantMessage, SDKMessage, SDKUserMessage } from '@proma/shared'

const MAX_MESSAGES = 12

type ContextMessage = Pick<ChatMessage, 'role' | 'content'>

function formatContext(recentFirst: ContextMessage[]): string {
  return recentFirst.reverse()
    .map(({ role, content }) => `${role}: ${content.slice(-PROMPT_ENHANCEMENT_CONTEXT_MAX_CHARS)}`)
    .join('\n\n')
    .slice(-PROMPT_ENHANCEMENT_CONTEXT_MAX_CHARS)
}

export function buildChatEnhancementContext(
  messages: readonly ChatMessage[],
  lastDividerId: string | undefined,
  contextLength: number | 'infinite',
): string {
  if (contextLength === 0) return ''
  const divider = lastDividerId ? messages.findIndex((message) => message.id === lastDividerId) : -1
  // 分页窗口不一定包含分隔线；无法确认时不带历史。
  if (lastDividerId && divider < 0) return ''
  const recent: ContextMessage[] = []
  let turns = 0
  for (let i = messages.length - 1; i > divider && recent.length < MAX_MESSAGES; i--) {
    const message = messages[i]!
    if (message.content.trim()) recent.push(message)
    if (message.role === 'user' && ++turns === contextLength) break
  }
  return formatContext(recent)
}

export function buildAgentEnhancementContext(messages: readonly SDKMessage[]): string {
  const recent: ContextMessage[] = []
  for (let i = messages.length - 1; i >= 0 && recent.length < MAX_MESSAGES; i--) {
    const entry = messages[i]!
    if (entry.type === 'system' && entry.subtype === 'compact_boundary') break
    if (entry.type !== 'user' && entry.type !== 'assistant') continue
    const message = entry as SDKUserMessage | SDKAssistantMessage
    if (message.parent_tool_use_id || (message.type === 'user' && message.isSynthetic)) continue
    const text = message.message?.content
      ?.flatMap((block) => block.type === 'text' && typeof block.text === 'string' ? [block.text] : [])
      .join('\n')
    if (text?.trim()) recent.push({ role: message.type, content: text })
  }
  return formatContext(recent)
}
