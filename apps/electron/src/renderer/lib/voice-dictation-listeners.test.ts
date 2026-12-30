import { afterEach, describe, expect, test } from 'bun:test'
import { createStore } from 'jotai'
import { appModeAtom } from '../atoms/app-mode'
import { currentConversationIdAtom, conversationDraftsAtom } from '../atoms/chat-atoms'
import { currentAgentSessionIdAtom, agentSessionDraftsAtom } from '../atoms/agent-atoms'
import { activeTabIdAtom, tabsAtom } from '../atoms/tab-atoms'
import { registerVoiceDictationListeners } from './voice-dictation-listeners'

type InsertListener = Parameters<Window['electronAPI']['onVoiceDictationInsertText']>[0]
const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
afterEach(() => {
  if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
  else Reflect.deleteProperty(globalThis, 'window')
})

function harness(withAgent: boolean) {
  const store = createStore()
  const events = new EventTarget()
  const acknowledgements: Array<{ sessionId: string; delivered: boolean }> = []
  let insert!: InsertListener
  let cleaned = 0
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    dispatchEvent: events.dispatchEvent.bind(events),
    electronAPI: {
      onVoiceDictationPreviewText: () => () => { cleaned++ },
      onVoiceDictationClearPreviewText: () => () => { cleaned++ },
      onVoiceDictationInsertText: (listener: InsertListener) => { insert = listener; return () => { cleaned++ } },
      acknowledgeVoiceDictationTextDelivery: (ack: typeof acknowledgements[number]) => acknowledgements.push(ack),
    },
  } })
  store.set(tabsAtom, [
    { id: 'legacy', type: 'chat', sessionId: 'legacy', title: '旧聊天' },
    ...(withAgent ? [{ id: 'agent-tab', type: 'agent' as const, sessionId: 'task', title: '任务' }] : []),
  ])
  store.set(activeTabIdAtom, 'legacy')
  store.set(appModeAtom, 'chat')
  store.set(currentConversationIdAtom, 'legacy')
  const cleanup = registerVoiceDictationListeners(store)
  return { store, events, insert, acknowledgements, cleanup, cleaned: () => cleaned }
}

describe('语音输入生产监听器', () => {
  test('旧 Chat 目标回退到 Agent 时同步活动标签，并只写 Agent 草稿', () => {
    const h = harness(true)
    const chatDrafts = h.store.get(conversationDraftsAtom)
    h.insert({ sessionId: 'voice', text: ' 合成听写 ', targetInputId: null })
    expect(h.store.get(activeTabIdAtom)).toBe('agent-tab')
    expect(h.store.get(appModeAtom)).toBe('agent')
    expect(h.store.get(currentConversationIdAtom)).toBeNull()
    expect(h.store.get(currentAgentSessionIdAtom)).toBe('task')
    expect(h.store.get(agentSessionDraftsAtom).get('task')).toBe('合成听写')
    expect(h.store.get(conversationDraftsAtom)).toBe(chatDrafts)
    expect(h.acknowledgements).toEqual([{ sessionId: 'voice', delivered: true }])
    h.cleanup()
    expect(h.cleaned()).toBe(3)
  })

  test('没有 Agent 时不写任何草稿并回报未投递', () => {
    const h = harness(false)
    const chatDrafts = h.store.get(conversationDraftsAtom)
    const agentDrafts = h.store.get(agentSessionDraftsAtom)
    h.insert({ sessionId: 'voice', text: '合成听写', targetInputId: null })
    expect(h.store.get(conversationDraftsAtom)).toBe(chatDrafts)
    expect(h.store.get(agentSessionDraftsAtom)).toBe(agentDrafts)
    expect(h.acknowledgements).toEqual([{ sessionId: 'voice', delivered: false }])
    h.cleanup()
  })

  test('冻结的输入目标失效时不误投其他 Agent', () => {
    const h = harness(true)
    h.insert({ sessionId: 'voice', text: '合成听写', targetInputId: 'missing-input' })
    expect(h.store.get(agentSessionDraftsAtom).size).toBe(0)
    expect(h.acknowledgements).toEqual([{ sessionId: 'voice', delivered: false }])
    h.cleanup()
  })

  test('已挂载输入框消费事件时不触发全局回退', () => {
    const h = harness(true)
    h.events.addEventListener('proma:insert-voice-dictation-text', (event) => event.preventDefault())
    h.insert({ sessionId: 'voice', text: '合成听写', targetInputId: 'side-chat-input' })
    expect(h.store.get(activeTabIdAtom)).toBe('legacy')
    expect(h.store.get(agentSessionDraftsAtom).size).toBe(0)
    expect(h.acknowledgements).toEqual([{ sessionId: 'voice', delivered: true }])
    h.cleanup()
  })
})
