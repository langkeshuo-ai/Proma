import { describe, expect, test } from 'bun:test'
import type { ChatMessage, SDKMessage } from '@proma/shared'
import { buildAgentEnhancementContext, buildChatEnhancementContext } from './prompt-enhancement-context'

function chat(id: string, role: ChatMessage['role'] = 'user', content = id): ChatMessage {
  return { id, role, content, createdAt: 0 }
}

function agent(type: 'user' | 'assistant', text: string, parentToolUseId: string | null = null): SDKMessage {
  return { type, message: { content: [{ type: 'text', text }] }, parent_tool_use_id: parentToolUseId }
}

describe('提示词增强的上下文', () => {
  test('Chat 只保留分隔线之后且在轮数限制内的消息', () => {
    const messages = [chat('old'), chat('divider', 'assistant'), chat('prior'), chat('new'), chat('answer', 'assistant')]
    expect(buildChatEnhancementContext(messages, 'divider', 1)).toBe('user: new\n\nassistant: answer')
    expect(buildChatEnhancementContext(messages, 'divider', 'infinite')).toBe('user: prior\n\nuser: new\n\nassistant: answer')
  })

  test('Chat 的零上下文或缺失分隔线不会带出历史', () => {
    const messages = [chat('not-for-enhancement')]
    expect(buildChatEnhancementContext(messages, undefined, 0)).toBe('')
    expect(buildChatEnhancementContext(messages, 'not-in-page', 'infinite')).toBe('')
  })

  test('Agent 不加入压缩前的文本、注入消息、工具子消息或思考块', () => {
    const messages: SDKMessage[] = [
      agent('user', 'old'),
      { type: 'system', subtype: 'compact_boundary' },
      { type: 'user', isSynthetic: true, parent_tool_use_id: null, message: { content: [{ type: 'text', text: 'injected' }] } },
      agent('assistant', 'tool detail', 'tool-id'),
      agent('user', 'new'),
      { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'thinking', thinking: 'hidden' }, { type: 'text', text: 'answer' }] } },
    ]
    expect(buildAgentEnhancementContext(messages)).toBe('user: new\n\nassistant: answer')
  })

  test('只取最近 12 条、最后 16000 字符', () => {
    const messages = Array.from({ length: 14 }, (_, i) => chat(`item-${i}`))
    const context = buildChatEnhancementContext(messages, undefined, 'infinite')
    expect(context.split('\n\n')).toHaveLength(12)
    expect(context.startsWith('user: item-2\n')).toBe(true)
    const long = buildChatEnhancementContext([chat('long', 'user', 'x'.repeat(17_000) + 'end')], undefined, 'infinite')
    expect(long.length).toBe(16_000)
    expect(long.endsWith('end')).toBe(true)
  })
})
