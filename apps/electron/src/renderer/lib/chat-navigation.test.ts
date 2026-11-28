import { describe, expect, it } from 'bun:test'
import { getUserMessageNavigationItems } from './chat-navigation'

const messages = [
  { id: 'u1', role: 'user', content: '用户问题', createdAt: 1 },
  { id: 'a1', role: 'assistant', content: 'Agent 回复', createdAt: 2 },
  { id: 'u2', role: 'user', content: '第二个问题', createdAt: 3 },
] as const

describe('消息导航', () => {
  it('只生成用户消息条目，不展示 Agent 回复', () => {
    expect(getUserMessageNavigationItems(messages)).toEqual([
      { id: 'u1', role: 'user', preview: '用户问题' },
      { id: 'u2', role: 'user', preview: '第二个问题' },
    ])
  })
})
