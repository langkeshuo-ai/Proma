import * as React from 'react'
import { expect, mock, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { createStore, Provider } from 'jotai'
import { renderToString } from 'react-dom/server'
import { activeTabIdAtom, tabsAtom } from '../../atoms/tab-atoms'
import { currentAgentSessionIdAtom } from '../../atoms/agent-atoms'

if (process.env.PROMA_TAB_CONTENT_CHILD !== '1') {
  test('旧标签渲染在隔离进程验证，组件替身不污染其它用例', () => {
    const run = spawnSync(process.execPath, ['test', import.meta.filename], {
      env: { ...process.env, PROMA_TAB_CONTENT_CHILD: '1' }, stdio: 'inherit',
    })
    expect(run.status).toBe(0)
  })
} else {
  // 仅替换重型叶子视图；实际 TabContent 决定渲染哪个 session。
  mock.module('@/components/agent', () => ({ AgentView: ({ sessionId }: { sessionId: string }) => <div>{sessionId}</div> }))
  mock.module('@/components/diff/PreviewTabContent', () => ({ PreviewTabContent: () => <div>preview</div> }))
  mock.module('@/components/welcome/WelcomeView', () => ({ WelcomeView: () => <div>agent-landing</div> }))
  const { TabContent } = await import('./TabContent')

  test.each([true, false])('旧 Chat 渲染优先当前 Agent，无当前目标则使用首个 Agent：preferred=%j', (preferred) => {
    const store = createStore()
    store.set(tabsAtom, [
      { id: 'chat', type: 'chat', sessionId: 'chat', title: '旧聊天' },
      { id: 'first', type: 'agent', sessionId: 'first-agent', title: '第一个' },
      { id: 'preferred', type: 'agent', sessionId: 'preferred-agent', title: '当前' },
    ])
    store.set(activeTabIdAtom, 'chat')
    store.set(currentAgentSessionIdAtom, preferred ? 'preferred-agent' : null)
    const html = renderToString(<Provider store={store}><TabContent tabId="chat" /></Provider>)
    expect(html).toContain(preferred ? 'preferred-agent' : 'first-agent')
    expect(html).not.toContain(preferred ? 'first-agent' : 'preferred-agent')
    expect(store.get(activeTabIdAtom)).toBe('chat')
  })

  test('只有旧 Chat 和 preview 时渲染 Agent landing，保留原标签数据', () => {
    const store = createStore()
    store.set(tabsAtom, [
      { id: 'chat', type: 'chat', sessionId: 'chat', title: '旧聊天' },
      { id: 'preview', type: 'preview', sessionId: 'preview', title: '预览' },
    ])
    const tabs = store.get(tabsAtom)
    expect(renderToString(<Provider store={store}><TabContent tabId="chat" /></Provider>)).toContain('agent-landing')
    expect(store.get(tabsAtom)).toBe(tabs)
  })
}
