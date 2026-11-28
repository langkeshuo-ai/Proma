import { describe, expect, it } from 'bun:test'
import type { ConversationMeta } from '@proma/shared'
import { getOrCreateSideChat, isVisibleSavedConversation } from './side-chat'

function createConversation(isDraft?: boolean): ConversationMeta {
  return {
    id: isDraft ? 'draft-side-chat' : 'saved-chat',
    title: '侧边问答',
    createdAt: 1,
    updatedAt: 1,
    ...(isDraft === undefined ? {} : { isDraft }),
  }
}

describe('侧边聊天生命周期', () => {
  it('并发打开请求共享同一个全局侧边聊天创建结果', async () => {
    let resolveCreate: ((conversation: ConversationMeta) => void) | undefined
    let createCount = 0
    const create = (): Promise<ConversationMeta> => {
      createCount += 1
      return new Promise((resolve) => { resolveCreate = resolve })
    }

    const first = getOrCreateSideChat('session-a', create)
    const second = getOrCreateSideChat('session-b', create)
    expect(first).toBe(second)
    expect(createCount).toBe(1)

    resolveCreate?.(createConversation(true))
    await expect(first).resolves.toMatchObject({ id: 'draft-side-chat' })
  })

  it('未保存侧边聊天不进入左侧列表，保存后进入左侧列表', () => {
    expect(isVisibleSavedConversation(createConversation(true))).toBe(false)
    expect(isVisibleSavedConversation(createConversation(false))).toBe(true)
    expect(isVisibleSavedConversation(createConversation())).toBe(true)
  })
})
