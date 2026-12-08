import { expect, mock, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import * as React from 'react'
import { createStore, Provider } from 'jotai'
import { renderToString } from 'react-dom/server'
import type { GenerateTitleInput, StreamCompleteEvent } from '@proma/shared'
import { conversationsAtom } from '../atoms/chat-atoms'
import { tabsAtom } from '../atoms/tab-atoms'

if (process.env.PROMA_COMPLETE_TITLE_CHILD !== '1') {
  test('旁聊完成事件在独立进程验证标题日志', () => {
    const result = spawnSync(process.execPath, ['test', import.meta.filename], { env: { ...process.env, PROMA_COMPLETE_TITLE_CHILD: '1' }, stdio: 'inherit' })
    expect(result.status).toBe(0)
  })
} else {
  const effects: Array<() => void | (() => void)> = []
  // SSR 不执行 effect；只捕获注册时机，执行实际生产 listener，不替换算法。
  mock.module('react', () => ({ ...React, useEffect: (effect: () => void | (() => void)) => { effects.push(effect) } }))
  const { registerPendingTitle, useGlobalChatListeners } = await import('./useGlobalChatListeners')
  test.each(['success', 'generate-error', 'persist-error'] as const)('旁聊标题 %s 保留状态行为但正文和标题不进日志', async (mode) => {
    const body = 'PRIVATE_COMPLETION_BODY_76'
    const title = 'PRIVATE_COMPLETION_TITLE_77'
    const store = createStore()
    const conversation = { id: 'synthetic-completion', title: '新对话', createdAt: 1, updatedAt: 1, isSideChat: true }
    store.set(conversationsAtom, [conversation])
    store.set(tabsAtom, [{ id: conversation.id, sessionId: conversation.id, type: 'chat', title: conversation.title }])
    let complete!: (event: StreamCompleteEvent) => void
    let generated: GenerateTitleInput | undefined
    let saved: string | undefined
    let resolveSaved!: () => void
    const persisted = new Promise<void>(resolve => { resolveSaved = resolve })
    const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { electronAPI: {
      onStreamChunk: () => () => {}, onStreamReasoning: () => () => {}, onStreamError: () => () => {}, onStreamToolActivity: () => () => {},
      onStreamComplete: (callback: typeof complete) => { complete = callback; return () => {} },
      listConversations: async () => [conversation],
      generateTitle: async (input: GenerateTitleInput) => {
        generated = input
        if (mode === 'generate-error') { resolveSaved(); throw new Error(body + title) }
        return title
      },
      updateConversationTitle: async (_id: string, value: string) => {
        saved = value
        resolveSaved()
        if (mode === 'persist-error') throw new Error(body + title)
        return { ...conversation, title: value }
      },
    } } })
    const original = { log: console.log, warn: console.warn, error: console.error }
    const output: string[] = []
    const cleanups: Array<() => void> = []
    try {
      effects.length = 0
      function Probe() { useGlobalChatListeners(); return null }
      renderToString(<Provider store={store}><Probe /></Provider>)
      for (const effect of effects) { const cleanup = effect(); if (cleanup) cleanups.push(cleanup) }
      registerPendingTitle(conversation.id, { userMessage: body, channelId: 'synthetic', modelId: 'synthetic' })
      console.log = console.warn = console.error = (...args: unknown[]) => output.push(args.map(value => value instanceof Error ? value.message : typeof value === 'object' ? JSON.stringify(value) : String(value)).join(' '))
      complete({ conversationId: conversation.id } as StreamCompleteEvent)
      await persisted
      await Promise.resolve(); await Promise.resolve()
      expect(generated?.userMessage).toBe(body)
      expect(saved).toBe(mode === 'generate-error' ? undefined : title)
      const expectedTitle = mode === 'success' ? title : conversation.title
      expect(store.get(conversationsAtom)[0]?.title).toBe(expectedTitle)
      expect(store.get(tabsAtom)[0]?.title).toBe(expectedTitle)
      expect(output.join('\n')).not.toContain(body)
      expect(output.join('\n')).not.toContain(title)
    } finally {
      Object.assign(console, original)
      for (const cleanup of cleanups) cleanup()
      if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow)
      else Reflect.deleteProperty(globalThis, 'window')
    }
  })
}
