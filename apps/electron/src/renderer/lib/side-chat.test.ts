import { createStore } from 'jotai'
import { appModeAtom } from '../atoms/app-mode'
import { sideChatModeMapAtom, switchSideChatModeAtom } from '../atoms/side-chat-atoms'
import { conversationsAtom, currentConversationIdAtom } from '../atoms/chat-atoms'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { createSideChatAgentSession, forgetSideChatAgentSession, ensureSideChatConversation } from './side-chat'

const originalWindow = globalThis.window

interface FakeSession {
  id: string
  title: string
  channelId?: string
  modelId?: string
  workspaceId?: string
  isDraft?: boolean
  isSideChat?: boolean
}

const parent: FakeSession = {
  id: 'parent-session',
  title: '主会话',
  channelId: 'channel-1',
  modelId: 'model-1',
  workspaceId: 'workspace-1',
}

let sessions: FakeSession[] = []
let createCalls: Array<{ title?: string; channelId?: string; workspaceId?: string; modelId?: string; isDraft?: boolean; isSideChat?: boolean }> = []
/** 可选的创建延迟：让并发去重测试能制造真实的“创建中”窗口。 */
let createDelayMs = 0
let chatCalls: Array<{ title?: string; modelId?: string; channelId?: string; options?: { isDraft?: boolean; isSideChat?: boolean } }> = []
let failNextChat = false

function installFakeApi(): void {
  const api = {
    createConversation: async (title?: string, modelId?: string, channelId?: string, options?: { isDraft?: boolean; isSideChat?: boolean }) => {
      chatCalls.push({ title, modelId, channelId, options })
      if (failNextChat) { failNextChat = false; throw new Error('创建失败') }
      return { id: `chat-${chatCalls.length}`, title, modelId, channelId, ...options }
    },
    listAgentSessions: async (): Promise<FakeSession[]> => sessions,
    createAgentSession: async (
      title?: string,
      channelId?: string,
      workspaceId?: string,
      modelId?: string,
      isDraft?: boolean,
      isSideChat?: boolean,
    ): Promise<FakeSession> => {
      createCalls.push({ title, channelId, workspaceId, modelId, isDraft, isSideChat })
      if (createDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, createDelayMs))
      const created: FakeSession = {
        id: `side-${createCalls.length}`,
        title: title ?? '侧边聊天',
        channelId,
        modelId,
        workspaceId,
        isDraft,
        isSideChat,
      }
      sessions = [created, ...sessions]
      return created
    },
  }
  ;(globalThis as unknown as { window: unknown }).window = { electronAPI: api }
}

beforeEach(() => {
  sessions = [parent]
  createCalls = []
  createDelayMs = 0
  chatCalls = []
  failNextChat = false
  forgetSideChatAgentSession()
  installFakeApi()
})

afterEach(() => {
  forgetSideChatAgentSession()
  globalThis.window = originalWindow
})

describe('侧边聊天（Agent 运行时）', () => {
  it('创建的是 Agent 会话，并继承主会话的渠道、模型与工作区', async () => {
    const session = await createSideChatAgentSession(parent.id)
    expect(session.id).toBe('side-1')
    expect(createCalls).toHaveLength(1)
    expect(createCalls[0]).toMatchObject({
      title: '侧边聊天',
      channelId: parent.channelId,
      modelId: parent.modelId,
      workspaceId: parent.workspaceId,
      isDraft: true,
      isSideChat: true,
    })
  })

  it('连续点击每次新建一条，支持多个侧边聊天', async () => {
    const first = await createSideChatAgentSession(parent.id)
    const second = await createSideChatAgentSession(parent.id)
    const third = await createSideChatAgentSession(parent.id)
    expect(second.id).not.toBe(first.id)
    expect(third.id).not.toBe(first.id)
    expect(third.id).not.toBe(second.id)
    expect(createCalls).toHaveLength(3)
  })

  it('同一次点击内的并发调用只创建一条（去重）', async () => {
    createDelayMs = 5
    const [a, b] = await Promise.all([
      createSideChatAgentSession(parent.id),
      createSideChatAgentSession(parent.id),
    ])
    expect(a.id).toBe(b.id)
    expect(createCalls).toHaveLength(1)
  })

  it('不同父会话各自独立创建', async () => {
    sessions = [parent, { id: 'other-parent', title: '另一个主会话' }]
    const first = await createSideChatAgentSession(parent.id)
    const other = await createSideChatAgentSession('other-parent')
    expect(other.id).not.toBe(first.id)
    expect(createCalls).toHaveLength(2)
  })
})


describe('侧边聊天切换 Chat 问答', () => {
  it('首次切换继承当前侧边 Agent 模型并保持隐藏', async () => {
    const side = await createSideChatAgentSession(parent.id)
    const chat = await ensureSideChatConversation(side.id)
    expect(chat.id).toBe('chat-1')
    expect(chatCalls[0]).toEqual({ title: '侧边聊天', modelId: 'model-1', channelId: 'channel-1', options: { isDraft: true, isSideChat: true } })
    expect(sessions.some((s) => s.id === side.id)).toBe(true)
  })
  it('反复及并发切回 Chat 保留同一会话，不覆盖历史', async () => {
    const side = await createSideChatAgentSession(parent.id)
    const [first, second] = await Promise.all([ensureSideChatConversation(side.id), ensureSideChatConversation(side.id)])
    const again = await ensureSideChatConversation(side.id)
    expect([first.id, second.id, again.id]).toEqual(['chat-1', 'chat-1', 'chat-1'])
    expect(chatCalls).toHaveLength(1)
  })
  it('不同侧边标签拥有独立问答记录', async () => {
    const first = await createSideChatAgentSession(parent.id)
    const second = await createSideChatAgentSession(parent.id)
    const a = await ensureSideChatConversation(first.id)
    const b = await ensureSideChatConversation(second.id)
    expect(a.id).not.toBe(b.id)
  })
  it('创建失败不缓存失败结果，下次可重试', async () => {
    const side = await createSideChatAgentSession(parent.id)
    failNextChat = true
    await expect(ensureSideChatConversation(side.id)).rejects.toThrow('创建失败')
    expect((await ensureSideChatConversation(side.id)).id).toBe('chat-2')
  })
})


describe('侧边模式切换状态集成', () => {
  it('切换及切回只更新该侧边标签，主模式/当前 Chat 选择不动', async () => {
    const store = createStore()
    store.set(appModeAtom, 'agent')
    store.set(currentConversationIdAtom, 'main-chat')
    await store.set(switchSideChatModeAtom, { sessionId: parent.id, mode: 'chat' })
    expect(store.get(sideChatModeMapAtom).get(parent.id)).toEqual({ mode: 'chat', conversationId: 'chat-1' })
    expect(store.get(appModeAtom)).toBe('agent')
    expect(store.get(currentConversationIdAtom)).toBe('main-chat')
    expect(store.get(conversationsAtom).filter((item) => !item.isDraft)).toHaveLength(0)
    await store.set(switchSideChatModeAtom, { sessionId: parent.id, mode: 'agent' })
    await store.set(switchSideChatModeAtom, { sessionId: parent.id, mode: 'chat' })
    expect(store.get(sideChatModeMapAtom).get(parent.id)?.conversationId).toBe('chat-1')
    expect(chatCalls).toHaveLength(1)
  })
  it('切换第二个侧边标签不会覆盖第一个标签模式和记录', async () => {
    const store = createStore()
    await store.set(switchSideChatModeAtom, { sessionId: 'side-a', mode: 'chat' })
    await store.set(switchSideChatModeAtom, { sessionId: 'side-b', mode: 'agent' })
    expect([...store.get(sideChatModeMapAtom)]).toEqual([
      ['side-a', { mode: 'chat', conversationId: 'chat-1' }],
      ['side-b', { mode: 'agent', conversationId: undefined }],
    ])
  })
  it('创建问答失败时保留原 Agent 模式且不修改主模式', async () => {
    const store = createStore()
    failNextChat = true
    await expect(store.set(switchSideChatModeAtom, { sessionId: parent.id, mode: 'chat' })).rejects.toThrow('创建失败')
    expect(store.get(sideChatModeMapAtom).get(parent.id)).toBeUndefined()
    expect(store.get(appModeAtom)).toBe('agent')
    expect(store.get(conversationsAtom)).toHaveLength(0)
  })
})
