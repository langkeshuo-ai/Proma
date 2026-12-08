import * as React from 'react'
import { expect, mock, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { createStore, Provider } from 'jotai'
import { renderToString } from 'react-dom/server'
import type { ChatSendInput } from '@proma/shared'
import { selectedModelAtom, conversationsAtom } from '../../atoms/chat-atoms'

if (process.env.PROMA_CHAT_SEND_CHILD !== '1') {
  test('ChatView 真实发送回调在隔离进程验证日志隐私', () => {
    const run = spawnSync(process.execPath, ['test', import.meta.filename], {
      env: { ...process.env, PROMA_CHAT_SEND_CHILD: '1' }, stdio: 'inherit',
    })
    expect(run.status).toBe(0)
  })
} else {
  let send!: (content: string) => Promise<boolean>
  // 叶子输入框只暴露生产 onSend，不替换实际发送逻辑、Jotai 或标题队列。
  mock.module('./ChatInput', () => ({ ChatInput: (props: { onSend: typeof send }) => { send = props.onSend; return null } }))
  mock.module('./ChatHeader', () => ({ ChatHeader: () => null }))
  mock.module('./ChatMessages', () => ({ ChatMessages: () => null }))
  mock.module('./AgentRecommendBanner', () => ({ AgentRecommendBanner: () => null }))
  mock.module('./PromptEditorSidebar', () => ({ PromptEditorSidebar: () => null }))
  mock.module('@/components/agent/CreateSubSessionDialog', () => ({ CreateSubSessionDialog: () => null }))
  const { ChatView } = await import('./ChatView')

  test('旁聊首条消息原样发送但正文不进入 console', async () => {
    const sentinel = 'PRIV_CHATVIEW_SENTINEL_9X'
    const store = createStore()
    store.set(selectedModelAtom, { channelId: 'synthetic', modelId: 'synthetic' })
    store.set(conversationsAtom, [{ id: 'synthetic-chat', title: '合成旁聊', createdAt: 1, updatedAt: 1, isSideChat: true }])
    const sent: ChatSendInput[] = []
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { electronAPI: {
      sendMessage: async (input: ChatSendInput) => { sent.push(input); return true },
    } } })
    const output: string[] = []
    const original = { log: console.log, warn: console.warn, error: console.error }
    try {
      renderToString(<Provider store={store}><ChatView conversationId="synthetic-chat" embedded /></Provider>)
      console.log = console.warn = console.error = (...args: unknown[]) => { output.push(args.map(value => typeof value === 'object' ? JSON.stringify(value) : String(value)).join(' ')) }
      expect(await send(sentinel)).toBe(true)
      expect(sent).toHaveLength(1)
      expect(sent[0]?.userMessage).toBe(sentinel)
      expect(output.join('\n')).not.toContain(sentinel)
    } finally {
      Object.assign(console, original)
      if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
      else Reflect.deleteProperty(globalThis, 'window')
    }
  })
}
