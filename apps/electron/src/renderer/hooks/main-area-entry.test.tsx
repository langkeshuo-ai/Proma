import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { createStore, Provider } from 'jotai'
import { renderToString } from 'react-dom/server'
import { appModeAtom } from '../atoms/app-mode'
import { currentAgentSessionIdAtom } from '../atoms/agent-atoms'
import { conversationsAtom, currentConversationIdAtom } from '../atoms/chat-atoms'
import { activeTabIdAtom, tabsAtom } from '../atoms/tab-atoms'
import type { TabItem } from '../atoms/tab-atoms'
import { useOpenSession } from './useOpenSession'
import { useSyncActiveTabSideEffects } from './useSyncActiveTabSideEffects'

const chat: TabItem = { id: 'old-chat', type: 'chat', sessionId: 'old-chat', title: '旧聊天' }
const agent: TabItem = { id: 'task', type: 'agent', sessionId: 'task', title: '任务' }

function harness(withAgent: boolean) {
  const store = createStore()
  store.set(appModeAtom, 'chat')
  store.set(tabsAtom, withAgent ? [chat, agent] : [chat])
  store.set(activeTabIdAtom, chat.id)
  store.set(currentAgentSessionIdAtom, withAgent ? agent.sessionId : null)
  store.set(currentConversationIdAtom, chat.sessionId)
  store.set(conversationsAtom, [{ id: chat.sessionId, title: chat.title, createdAt: 1, updatedAt: 2 }])
  let open!: ReturnType<typeof useOpenSession>
  let sync!: ReturnType<typeof useSyncActiveTabSideEffects>
  function Probe() { open = useOpenSession(); sync = useSyncActiveTabSideEffects(); return null }
  renderToString(<Provider store={store}><Probe /></Provider>)
  return { store, open, sync }
}

describe('主区导航生产 hook', () => {
  test.each([true, false])('Given 旧 Chat 打开请求和 Agent=%j When 调用真实 hook Then 回到 Agent 且不改写聊天记录', (withAgent) => {
    const { store, open } = harness(withAgent)
    const records = store.get(conversationsAtom)
    const tabs = store.get(tabsAtom)
    let opened = false
    open('chat', chat.sessionId, chat.title, { onOpened: () => { opened = true } })
    expect(store.get(appModeAtom)).toBe('agent')
    expect(store.get(currentConversationIdAtom)).toBeNull()
    expect(store.get(currentAgentSessionIdAtom)).toBe(withAgent ? agent.sessionId : null)
    expect(store.get(activeTabIdAtom)).toBe(withAgent ? agent.id : null)
    expect(store.get(tabsAtom)).toBe(tabs)
    expect(store.get(conversationsAtom)).toBe(records)
    expect(opened).toBe(false)
  })
  test.each([true, false])('Given 关闭标签后激活旧 Chat 和 Agent=%j When 同步生产副作用 Then 不进入 Chat', (withAgent) => {
    const { store, sync } = harness(withAgent)
    sync(chat)
    expect(store.get(appModeAtom)).toBe('agent')
    expect(store.get(currentConversationIdAtom)).toBeNull()
    expect(store.get(currentAgentSessionIdAtom)).toBe(withAgent ? agent.sessionId : null)
    expect(store.get(activeTabIdAtom)).toBe(withAgent ? agent.id : null)
  })
})
